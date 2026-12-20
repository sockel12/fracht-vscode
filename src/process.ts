import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import type { Command } from './core/command';
import type { ProcessResult } from './core/discovery';

export function runCommand(
  command: Command,
  timeoutMilliseconds: number,
  workingDirectory?: string,
): Promise<ProcessResult> {
  return new Promise((resolve) => {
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
          resolve({ kind: 'spawn-failed', code: error.code ?? undefined, message: error.message });
        }
      },
    );
  });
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
