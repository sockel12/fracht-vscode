import { execFile, spawn, type ChildProcess, type ChildProcessByStdio } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import type { Readable } from 'node:stream';
import type { Command } from './core/command';
import type { ProcessResult } from './core/discovery';

export function runCommand(
  command: Command,
  timeoutMilliseconds: number,
  workingDirectory?: string,
  environment?: Readonly<Record<string, string>>,
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const failed = (error: { readonly code?: unknown; readonly errno?: unknown; readonly message: string }): void => {
      resolve({
        kind: 'spawn-failed',
        code: typeof error.code === 'string' ? error.code : undefined,
        ...(typeof error.errno === 'number' ? { errno: error.errno } : {}),
        message: error.message,
      });
    };
    // A program for another system makes spawn throw at once (ENOEXEC) instead of reporting later.
    try {
      startExecFile(command, timeoutMilliseconds, workingDirectory, environment, resolve, failed);
    } catch (error) {
      failed(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function startExecFile(
  command: Command,
  timeoutMilliseconds: number,
  workingDirectory: string | undefined,
  environment: Readonly<Record<string, string>> | undefined,
  resolve: (result: ProcessResult) => void,
  failed: (error: { readonly code?: unknown; readonly errno?: unknown; readonly message: string }) => void,
): void {
  execFile(
    command.program,
    [...command.args],
    {
      timeout: timeoutMilliseconds,
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
      maxBuffer: 16 * 1024 * 1024,
      ...(workingDirectory === undefined ? {} : { cwd: workingDirectory }),
      ...(environment === undefined ? {} : { env: { ...process.env, ...environment } }),
    },
    (error, stdout, stderr) => {
      if (error === null) {
        resolve({ kind: 'exited', exitCode: 0, signal: null, stdout, stderr });
      } else if (typeof error.code === 'number' || error.signal !== undefined) {
        resolve({
          kind: 'exited',
          exitCode: typeof error.code === 'number' ? error.code : null,
          signal: error.signal ?? null,
          stdout,
          stderr,
        });
      } else {
        failed(error);
      }
    },
  );
}

const KILL_AFTER_MILLISECONDS = 3000;

// Starts the program as the leader of a process group of its own, so that it can be stopped
// together with the compilers it starts.
export function startGroup(
  command: Command,
  workingDirectory: string,
  environment: Readonly<Record<string, string>> = {},
): ChildProcessByStdio<null, Readable, Readable> {
  return spawn(command.program, [...command.args], {
    cwd: workingDirectory,
    env: { ...process.env, ...environment },
    detached: true,
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) {
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The group is gone already.
  }
}

export function stopGroup(child: ChildProcess): void {
  signalGroup(child, 'SIGTERM');
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      signalGroup(child, 'SIGKILL');
    }
  }, KILL_AFTER_MILLISECONDS);
  timer.unref();
}

export function isExecutableFile(candidate: string): boolean {
  try {
    if (!statSync(candidate).isFile()) {
      return false;
    }
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
