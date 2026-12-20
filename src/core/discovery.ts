import * as path from 'node:path';
import type { Command } from './command';
import { compareVersions, MINIMUM_VERSION, parseVersionOutput, type Version } from './version';

export type ProgramChoice = { readonly kind: 'search-path' } | { readonly kind: 'setting'; readonly program: string };

export interface InvalidSetting {
  readonly kind: 'setting-invalid';
  readonly value: string;
  readonly reason: string;
}

export function parsePathSetting(value: unknown, homeDirectory: string): ProgramChoice | InvalidSetting {
  if (value === undefined || value === null) {
    return { kind: 'search-path' };
  }
  if (typeof value !== 'string') {
    return { kind: 'setting-invalid', value: JSON.stringify(value), reason: 'it is not a text' };
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return { kind: 'search-path' };
  }
  if (trimmed === '~' || trimmed.startsWith('~/')) {
    return { kind: 'setting', program: path.join(homeDirectory, trimmed.slice(1)) };
  }
  if (!path.isAbsolute(trimmed)) {
    return { kind: 'setting-invalid', value: trimmed, reason: 'it is not an absolute path' };
  }
  return { kind: 'setting', program: path.normalize(trimmed) };
}

export function findOnPath(
  name: string,
  pathVariable: string | undefined,
  isExecutableFile: (candidate: string) => boolean,
): string | undefined {
  for (const directory of (pathVariable ?? '').split(path.delimiter)) {
    if (directory === '' || !path.isAbsolute(directory)) {
      continue;
    }
    const candidate = path.join(directory, name);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

export function versionCommand(program: string): Command {
  return { program, args: ['--version'] };
}

export type ProcessResult =
  | {
      readonly kind: 'exited';
      readonly exitCode: number | null;
      readonly signal: string | null;
      readonly stdout: string;
      readonly stderr: string;
    }
  | {
      readonly kind: 'spawn-failed';
      readonly code: string | undefined;
      readonly errno?: number;
      readonly message: string;
    };

export type ProgramSource = 'path' | 'setting';

export type FrachtStatus =
  | {
      readonly kind: 'ready';
      readonly program: string;
      readonly source: ProgramSource;
      readonly version: Version;
    }
  | InvalidSetting
  | { readonly kind: 'not-found'; readonly source: 'path' }
  | { readonly kind: 'not-found'; readonly source: 'setting'; readonly program: string }
  | {
      readonly kind: 'cannot-run';
      readonly program: string;
      readonly source: ProgramSource;
      readonly reason: string;
    }
  | {
      readonly kind: 'failed';
      readonly program: string;
      readonly source: ProgramSource;
      readonly ending: string;
      readonly stderr: string;
    }
  | {
      readonly kind: 'unrecognized';
      readonly program: string;
      readonly source: ProgramSource;
      readonly output: string;
    }
  | {
      readonly kind: 'too-old';
      readonly program: string;
      readonly source: ProgramSource;
      readonly version: Version;
    };

export function classifyVersionProbe(program: string, source: ProgramSource, result: ProcessResult): FrachtStatus {
  if (result.kind === 'spawn-failed') {
    if (result.code === 'ENOENT') {
      return source === 'setting' ? { kind: 'not-found', source, program } : { kind: 'not-found', source };
    }
    const reason = result.code === 'EACCES' ? 'permission denied (EACCES)' : result.message;
    return { kind: 'cannot-run', program, source, reason };
  }
  if (result.exitCode !== 0) {
    const ending =
      result.exitCode === null
        ? `was ended by the signal ${result.signal ?? 'unknown'}`
        : `exited with code ${String(result.exitCode)}`;
    return { kind: 'failed', program, source, ending, stderr: result.stderr.trim() };
  }
  const version = parseVersionOutput(result.stdout);
  if (version === undefined) {
    return { kind: 'unrecognized', program, source, output: result.stdout.trim() };
  }
  if (compareVersions(version, MINIMUM_VERSION) < 0) {
    return { kind: 'too-old', program, source, version };
  }
  return { kind: 'ready', program, source, version };
}
