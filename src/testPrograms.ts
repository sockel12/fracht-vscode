import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import * as path from 'node:path';
import { parseListJson, parseListText, type TestList } from './core/googletestList';
import { LineBuffer } from './core/terminalOutput';
import {
  cannotRunMessage,
  describeExit,
  isForeignProgram,
  listFailedMessage,
  ranThroughShell,
  type Exit,
} from './core/testMessages';
import { runCommand, startGroup, stopGroup } from './process';

const LIST_TIMEOUT_MILLISECONDS = 60_000;

export type ListOutcome =
  { readonly ok: true; readonly list: TestList } | { readonly ok: false; readonly message: string };

function firstLines(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, 3)
    .join(' ');
}

export function scratchFile(directory: string, kind: string): string {
  return path.join(directory, `${kind}-${randomUUID()}.json`);
}

export function readAndRemove(file: string): string | undefined {
  try {
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  } finally {
    rmSync(file, { force: true });
  }
}

export function fileStart(file: string): Uint8Array {
  const start = new Uint8Array(4);
  try {
    const descriptor = openSync(file, 'r');
    try {
      readSync(descriptor, start, 0, start.length, 0);
    } finally {
      closeSync(descriptor);
    }
  } catch {
    // An unreadable file has no magic.
  }
  return start;
}

// Asks a built googletest program for its tests, in the directory its tests run in.
export async function listTests(
  file: string,
  workingDirectory: string,
  scratch: string,
  target: string | undefined,
  environment: Readonly<Record<string, string>> | undefined,
): Promise<ListOutcome> {
  const output = scratchFile(scratch, 'list');
  const result = await runCommand(
    { program: file, args: ['--gtest_list_tests', `--gtest_output=json:${output}`] },
    LIST_TIMEOUT_MILLISECONDS,
    workingDirectory,
    environment,
  );
  const written = readAndRemove(output);
  if (result.kind === 'spawn-failed') {
    const foreign = isForeignProgram(result.code, result.errno, existsSync(file));
    return { ok: false, message: cannotRunMessage(file, result.message, foreign ? target : undefined) };
  }
  if (target !== undefined && ranThroughShell(result.exitCode, fileStart(file))) {
    return {
      ok: false,
      message: cannotRunMessage(file, describeExit({ code: result.exitCode, signal: result.signal }), target),
    };
  }
  if (result.exitCode !== 0) {
    const exit = describeExit({ code: result.exitCode, signal: result.signal });
    const said = firstLines(result.stderr);
    return { ok: false, message: listFailedMessage(file, said === '' ? exit : `${exit}: ${said}`) };
  }
  if (written !== undefined) {
    const parsed = parseListJson(written);
    if (parsed.ok) {
      return parsed;
    }
  }
  return { ok: true, list: parseListText(result.stdout) };
}

export type ProgramEnd =
  | { readonly kind: 'exited'; readonly exit: Exit }
  | {
      readonly kind: 'spawn-failed';
      readonly code: string | undefined;
      readonly errno?: number;
      readonly message: string;
    };

export interface RunningProgram {
  readonly ended: Promise<ProgramEnd>;
  stop(): void;
}

// Starts a test program in a process group of its own, as fracht's tasks start fracht, so that
// stopping it also stops what it started. Each line of its output reaches `line` as it comes.
export function startTestProgram(
  file: string,
  args: readonly string[],
  workingDirectory: string,
  environment: Readonly<Record<string, string>>,
  line: (text: string, stream: 'stdout' | 'stderr') => void,
): RunningProgram {
  let child: ReturnType<typeof startGroup>;
  try {
    child = startGroup({ program: file, args }, workingDirectory, environment);
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    const errno: unknown = 'errno' in failure ? failure.errno : undefined;
    const code: unknown = 'code' in failure ? failure.code : undefined;
    return {
      ended: Promise.resolve({
        kind: 'spawn-failed',
        code: typeof code === 'string' ? code : undefined,
        ...(typeof errno === 'number' ? { errno } : {}),
        message: failure.message,
      }),
      stop: () => undefined,
    };
  }
  const stdout = new LineBuffer();
  const stderr = new LineBuffer();
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    for (const text of stdout.push(chunk)) {
      line(text, 'stdout');
    }
  });
  child.stderr.on('data', (chunk: string) => {
    for (const text of stderr.push(chunk)) {
      line(text, 'stderr');
    }
  });
  const ended = new Promise<ProgramEnd>((resolve) => {
    let done = false;
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (!done) {
        done = true;
        resolve({
          kind: 'spawn-failed',
          code: error.code,
          ...(error.errno === undefined ? {} : { errno: error.errno }),
          message: error.message,
        });
      }
    });
    child.on('close', (code, signal) => {
      for (const text of stdout.end()) {
        line(text, 'stdout');
      }
      for (const text of stderr.end()) {
        line(text, 'stderr');
      }
      if (!done) {
        done = true;
        resolve({ kind: 'exited', exit: { code, signal } });
      }
    });
  });
  return {
    ended,
    stop: () => {
      stopGroup(child);
    },
  };
}
