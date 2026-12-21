// A stand-in for a test program built with googletest, which the fake fracht writes for
// `test --no-run`. It answers --gtest_list_tests and runs tests by replaying what a real one
// printed (googletest/, written by scripts/googletest-samples.mjs), with the sample's package
// directory replaced by the current one, and writes the file of --gtest_output=json:<file>.
// `fake-fracht.json` in the current directory sets { "googletest": { ... } }:
//   version  the googletest of the samples (default 1.18.0)
//   slow     Slow.TakesItsTime starts a child process, writes both process ids to
//            build/fake-gtest.json and waits to be stopped
//   crash    Crash.Aborts prints what the real one printed before it aborted, and aborts
// Each start is logged to FAKE_GTEST_CALLS as { program, args, cwd, module }, module being the
// variable OUR_MODULE_PATH or null.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import * as path from 'node:path';

export const GOOGLETEST_SAMPLES = path.join(__dirname, '..', '..', '..', 'test', 'fake-fracht', 'googletest');
const SAMPLE_DIRECTORY = /\/home\/you\/cxx\d+/g;
const COLOR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

interface Options {
  readonly version: string;
  readonly slow: boolean;
  readonly crash: boolean;
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? new Map<string, unknown>(Object.entries(value)).get(key)
    : undefined;
}

function options(cwd: string): Options {
  const file = path.join(cwd, 'fake-fracht.json');
  const chosen = existsSync(file) ? field(JSON.parse(readFileSync(file, 'utf8')), 'googletest') : undefined;
  const version = field(chosen, 'version');
  return {
    version: typeof version === 'string' ? version : '1.18.0',
    slow: field(chosen, 'slow') === true,
    crash: field(chosen, 'crash') === true,
  };
}

function relocate(value: unknown, directory: string): unknown {
  if (typeof value === 'string') {
    return value.replaceAll(SAMPLE_DIRECTORY, directory);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => relocate(item, directory));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, relocate(item, directory)]));
  }
  return value;
}

function sampleText(version: string, file: string, cwd: string): string {
  return readFileSync(path.join(GOOGLETEST_SAMPLES, version, file), 'utf8').replaceAll(SAMPLE_DIRECTORY, cwd);
}

function sampleJson(version: string, file: string, cwd: string): unknown {
  return relocate(JSON.parse(readFileSync(path.join(GOOGLETEST_SAMPLES, version, file), 'utf8')), cwd);
}

function option(args: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  return args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

function matches(name: string, pattern: string): boolean {
  const expression = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replaceAll('*', '.*')
    .replaceAll('?', '.');
  return new RegExp(`^${expression}$`).test(name);
}

// googletest's filter: patterns separated by `:`, the negative ones after the first `-`.
export function selected(name: string, filter: string | undefined): boolean {
  if (filter === undefined) {
    return true;
  }
  const dash = filter.indexOf('-');
  const positive = dash < 0 ? filter : filter.slice(0, dash);
  const negative = dash < 0 ? '' : filter.slice(dash + 1);
  const any = (patterns: string): boolean => patterns.split(':').some((pattern) => matches(name, pattern));
  return any(positive === '' ? '*' : positive) && (negative === '' || !any(negative));
}

interface Listed {
  readonly name: string;
  readonly classname: string;
  readonly line: number;
}

function listed(version: string, cwd: string): Listed[] {
  const suites = field(sampleJson(version, 'list-json.json', cwd), 'testsuites');
  return (Array.isArray(suites) ? suites : []).flatMap((suite: unknown) => {
    const classname = String(field(suite, 'name'));
    const tests = field(suite, 'testsuite');
    return (Array.isArray(tests) ? tests : []).map((test: unknown) => ({
      name: String(field(test, 'name')),
      classname,
      line: Number(field(test, 'line')),
    }));
  });
}

// The lines of each test in a recorded run, from its RUN line to its end, by full name.
function blocks(text: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let current: { name: string; lines: string[] } | undefined;
  for (const line of text.split('\n')) {
    const plain = line.replace(COLOR, '');
    const run = /^\[ RUN {6}\] (\S+)$/.exec(plain);
    if (run !== null) {
      current = { name: run[1] ?? '', lines: [line] };
      found.set(current.name, current.lines);
      continue;
    }
    current?.lines.push(line);
    if (current !== undefined && /^\[ *(OK|FAILED|SKIPPED) *\] /.test(plain) && plain.includes(current.name)) {
      current = undefined;
    }
  }
  return found;
}

function waitToBeStopped(cwd: string): void {
  const child = spawn('/bin/sleep', ['300'], { stdio: 'ignore' });
  mkdirSync(path.join(cwd, 'build'), { recursive: true });
  writeFileSync(path.join(cwd, 'build', 'fake-gtest.json'), JSON.stringify({ program: process.pid, child: child.pid }));
  setInterval(() => undefined, 60_000);
}

function results(version: string, cwd: string, ran: ReadonlySet<string>): unknown {
  const sample = sampleJson(version, 'run.json', cwd);
  const suites = field(sample, 'testsuites');
  return {
    ...(typeof sample === 'object' ? sample : {}),
    testsuites: (Array.isArray(suites) ? suites : [])
      .map((suite: unknown) => {
        const tests = field(suite, 'testsuite');
        return {
          ...(typeof suite === 'object' ? suite : {}),
          testsuite: (Array.isArray(tests) ? tests : []).filter((test: unknown) =>
            ran.has(`${String(field(suite, 'name'))}.${String(field(test, 'name'))}`),
          ),
        };
      })
      .filter((suite) => suite.testsuite.length > 0),
  };
}

// Synchronous, so that nothing is lost when the program aborts.
function print(text: string): void {
  writeSync(1, text);
}

function run(program: string, args: readonly string[]): number {
  const cwd = process.cwd();
  const calls = process.env.FAKE_GTEST_CALLS;
  if (calls !== undefined && calls !== '') {
    appendFileSync(
      calls,
      `${JSON.stringify({ program: path.basename(program), args, cwd, module: process.env.OUR_MODULE_PATH ?? null })}\n`,
    );
  }
  const chosen = options(cwd);
  const output = option(args, 'gtest_output');
  const json = output?.startsWith('json:') === true ? output.slice('json:'.length) : undefined;
  if (args.includes('--gtest_list_tests')) {
    print(sampleText(chosen.version, 'list.stdout', cwd));
    if (json !== undefined) {
      writeFileSync(json, JSON.stringify(sampleJson(chosen.version, 'list-json.json', cwd), null, 2));
    }
    return 0;
  }
  const color = args.includes('--gtest_color=yes');
  const paint = (text: string): string => (color ? text : text.replace(COLOR, ''));
  const filter = option(args, 'gtest_filter');
  const alsoDisabled = args.includes('--gtest_also_run_disabled_tests');
  const recorded = blocks(sampleText(chosen.version, 'run.stdout', cwd));
  const crashed = blocks(sampleText(chosen.version, 'crash.stdout', cwd));
  const tests = listed(chosen.version, cwd).filter((test) => {
    const name = `${test.classname}.${test.name}`;
    const disabled = /(^|\/)DISABLED_/.test(test.classname) || /(^|\/)DISABLED_/.test(test.name);
    return selected(name, filter) && (alsoDisabled || !disabled);
  });
  print(`Running main() from gmock_main.cc\n`);
  print(paint(`\x1b[0;32m[==========] \x1b[mRunning ${String(tests.length)} tests.\n`));
  let failed = false;
  const ran = new Set<string>();
  for (const test of tests) {
    const name = `${test.classname}.${test.name}`;
    if (name === 'Slow.TakesItsTime' && chosen.slow) {
      print(paint(`\x1b[0;32m[ RUN      ] \x1b[m${name}\n`));
      waitToBeStopped(cwd);
      return -1;
    }
    if (name === 'Crash.Aborts' && chosen.crash) {
      print(paint(`${(crashed.get(name) ?? []).join('\n')}\n`));
      process.kill(process.pid, 'SIGABRT');
      return -1;
    }
    const lines = recorded.get(name) ?? [
      `\x1b[0;32m[ RUN      ] \x1b[m${name}`,
      `${cwd}/tests/sample_test.cpp:${String(test.line + 1)}: Failure`,
      'Failed',
      '',
      `\x1b[0;31m[  FAILED  ] \x1b[m${name} (0 ms)`,
    ];
    failed = failed || lines.some((line) => line.replace(COLOR, '').startsWith('[  FAILED  ]'));
    ran.add(name);
    print(paint(`${lines.join('\n')}\n`));
  }
  print(paint(`\x1b[0;32m[==========] \x1b[m${String(tests.length)} tests ran.\n`));
  if (json !== undefined) {
    writeFileSync(json, JSON.stringify(results(chosen.version, cwd, ran), null, 2));
  }
  return failed ? 1 : 0;
}

if (require.main === module) {
  const [program = 'tests', ...args] = process.argv.slice(2);
  const exitCode = run(program, args);
  if (exitCode >= 0) {
    process.exitCode = exitCode;
  }
}
