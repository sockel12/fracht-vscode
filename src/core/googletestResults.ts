import { JsonObject, JsonShapeError, parseJson } from './json';

export type Outcome = 'passed' | 'failed' | 'skipped';

// A failed assertion, or the reason of GTEST_SKIP. `line` counts from 1.
export interface Finding {
  readonly file?: string;
  readonly line?: number;
  readonly message: string;
  readonly expected?: string;
  readonly actual?: string;
}

export interface CaseResult {
  readonly name: string;
  readonly outcome: Outcome;
  readonly durationMilliseconds?: number;
  readonly findings: readonly Finding[];
  // What the test printed before its first finding.
  readonly output: readonly string[];
}

export type StreamEvent =
  { readonly kind: 'started'; readonly name: string } | ({ readonly kind: 'finished' } & CaseResult);

// googletest colors only the tags, and leaves the colors out with --gtest_color=no or into a pipe.
const COLOR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

export function withoutColor(line: string): string {
  return line.replace(COLOR, '');
}

const TAG = /^\[ *(RUN|OK|FAILED|SKIPPED) *\] (\S+?)(?:,| |$)(.*)$/;
const DURATION = /\((\d+) ms\)$/;
const FINDING = /^(?:(.+):(\d+)|unknown file): (?:Failure|Skipped)$/;

function expectedAndActual(message: string): Pick<Finding, 'expected' | 'actual'> {
  const lines = message.split('\n');
  const equality = lines.indexOf('Expected equality of these values:');
  if (equality >= 0) {
    // Each value is a line with two spaces, and the value it has with four more after `Which is:`.
    const values: string[] = [];
    for (const line of lines.slice(equality + 1)) {
      const which = /^ {4}Which is: (.*)$/.exec(line);
      const literal = /^ {2}(\S.*)$/.exec(line);
      if (which !== null && values.length > 0) {
        values[values.length - 1] = which[1] ?? '';
      } else if (literal !== null && values.length < 2) {
        values.push(literal[1] ?? '');
      } else {
        break;
      }
    }
    const [expected, actual] = values;
    return expected === undefined || actual === undefined ? {} : { expected, actual };
  }
  const actual = lines.map((line) => /^ {2}Actual: (.*)$/.exec(line)?.[1]).find((value) => value !== undefined);
  const expected = lines.map((line) => /^Expected: (.*)$/.exec(line)?.[1]).find((value) => value !== undefined);
  return expected === undefined || actual === undefined ? {} : { expected, actual };
}

function trimBlankEnd(lines: readonly string[]): string[] {
  const kept = [...lines];
  while (kept.length > 0 && (kept.at(-1) ?? '').trim() === '') {
    kept.pop();
  }
  return kept;
}

function finding(file: string | undefined, line: number | undefined, lines: readonly string[]): Finding {
  const message = trimBlankEnd(lines).join('\n');
  return {
    ...(file === undefined ? {} : { file }),
    ...(line === undefined ? {} : { line }),
    message,
    ...expectedAndActual(message),
  };
}

// The lines a test printed between its RUN and its end: its own output, then each finding with
// the lines that follow it up to the next one.
export function readCaseLines(lines: readonly string[]): { findings: Finding[]; output: string[] } {
  const output: string[] = [];
  const findings: Finding[] = [];
  let current: { file?: string; line?: number; lines: string[] } | undefined;
  for (const line of lines) {
    const header = FINDING.exec(line);
    if (header !== null) {
      if (current !== undefined) {
        findings.push(finding(current.file, current.line, current.lines));
      }
      current = { lines: [], ...(header[1] === undefined ? {} : { file: header[1], line: Number(header[2]) }) };
    } else if (current === undefined) {
      output.push(line);
    } else {
      current.lines.push(line);
    }
  }
  if (current !== undefined) {
    findings.push(finding(current.file, current.line, current.lines));
  }
  return { findings, output: trimBlankEnd(output) };
}

// Reads googletest's standard output line by line, as the test program writes it, so that each
// test's result is known as soon as it ends.
export class GoogletestStream {
  private running: { name: string; lines: string[] } | undefined;

  line(raw: string): StreamEvent | undefined {
    const line = withoutColor(raw);
    const tag = TAG.exec(line);
    if (tag === null) {
      this.running?.lines.push(line);
      return undefined;
    }
    const [, kind, name = '', rest = ''] = tag;
    if (kind === 'RUN') {
      this.running = { name, lines: [] };
      return { kind: 'started', name };
    }
    // The summary at the end names the failed tests again, without a duration.
    const duration = DURATION.exec(rest);
    if (this.running?.name !== name || duration === null) {
      this.running?.lines.push(line);
      return undefined;
    }
    const lines = this.running.lines;
    this.running = undefined;
    return {
      kind: 'finished',
      name,
      outcome: kind === 'OK' ? 'passed' : kind === 'FAILED' ? 'failed' : 'skipped',
      durationMilliseconds: Number(duration[1]),
      ...readCaseLines(lines),
    };
  }

  // The test that was running when the output ended, with what it printed: the test program
  // crashed in it, or was stopped.
  interrupted(): { name: string; findings: Finding[]; output: string[] } | undefined {
    const running = this.running;
    this.running = undefined;
    return running === undefined ? undefined : { name: running.name, ...readCaseLines(running.lines) };
  }
}

export type ResultFile =
  { readonly ok: true; readonly results: readonly CaseResult[] } | { readonly ok: false; readonly problem: string };

// The file of --gtest_output=json:<file>, written when the test program ends normally. Tests it
// lists as NOTRUN (disabled, or filtered out) are left out.
export function parseResultJson(text: string): ResultFile {
  try {
    const root = JsonObject.from(parseJson(text), '');
    const suites = root.array('testsuites', (value, location) => {
      const suite = JsonObject.from(value, location);
      const name = suite.string('name');
      return suite.array('testsuite', (item, at) => readResult(name, item, at));
    });
    return { ok: true, results: suites.flat().filter((result): result is CaseResult => result !== undefined) };
  } catch (error) {
    if (error instanceof JsonShapeError) {
      return { ok: false, problem: `the results of googletest cannot be read: ${error.message}` };
    }
    throw error;
  }
}

function readResult(suite: string, value: unknown, location: string): CaseResult | undefined {
  const test = JsonObject.from(value, location);
  if (test.string('status') === 'NOTRUN') {
    return undefined;
  }
  const failures = test.optionalArray('failures', (item, at) => JsonObject.from(item, at).string('failure')) ?? [];
  const skips = test.optionalArray('skipped', (item, at) => JsonObject.from(item, at).optionalString('message') ?? '');
  const result = test.optionalString('result');
  const outcome: Outcome = failures.length > 0 ? 'failed' : result === 'SKIPPED' ? 'skipped' : 'passed';
  const seconds = /^(\d+(?:\.\d+)?)s$/.exec(test.optionalString('time') ?? '')?.[1];
  return {
    name: `${suite}.${test.string('name')}`,
    outcome,
    ...(seconds === undefined ? {} : { durationMilliseconds: Math.round(Number(seconds) * 1000) }),
    findings: (outcome === 'failed' ? failures : (skips ?? [])).map(resultFinding),
    output: [],
  };
}

// In the file, a finding starts with `<file>:<line>` or `unknown file` on a line of its own.
function resultFinding(text: string): Finding {
  const [first = '', ...rest] = text.split('\n');
  const place = /^(.+):(\d+)$/.exec(first);
  if (place !== null) {
    return finding(place[1], Number(place[2]), rest);
  }
  return finding(undefined, undefined, first === 'unknown file' ? rest : [first, ...rest]);
}
