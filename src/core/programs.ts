import type { ProcessResult } from './discovery';
import { parseMetadata, parseMetadataDocument, type Metadata, type MetadataDocument } from './metadata';

export type ExecutableKind = 'program' | 'test';

export interface Executable {
  readonly kind: ExecutableKind;
  readonly name: string;
  readonly path: string;
}

export function executableKey(executable: Pick<Executable, 'kind' | 'name'>): string {
  return `${executable.kind}:${executable.name}`;
}

export function executables(metadata: Metadata, withTests: boolean): Executable[] {
  return [
    ...metadata.programs.map((program) => ({ kind: 'program' as const, name: program.name, path: program.path })),
    ...(withTests ? metadata.tests.map((test) => ({ kind: 'test' as const, name: test.name, path: test.path })) : []),
  ];
}

export function findExecutable(metadata: Metadata, kind: ExecutableKind, name: string): Executable | undefined {
  return executables(metadata, true).find((candidate) => candidate.kind === kind && candidate.name === name);
}

// The last one chosen first, the others in fracht's order.
export function orderByLast<T extends Pick<Executable, 'kind' | 'name'>>(
  items: readonly T[],
  last: string | undefined,
): T[] {
  const index = items.findIndex((item) => executableKey(item) === last);
  const chosen = items[index];
  return chosen === undefined ? [...items] : [chosen, ...items.filter((_, other) => other !== index)];
}

export type ProgramDecision = { readonly kind: 'start'; readonly executable: Executable } | { readonly kind: 'ask' };

// F5 (`ask` false) starts the last one when it still exists; the command (`ask` true) always asks,
// so that one can switch. With one candidate there is nothing to choose.
export function decideProgram(
  candidates: readonly Executable[],
  last: string | undefined,
  ask: boolean,
): ProgramDecision {
  const [only] = candidates;
  if (candidates.length === 1 && only !== undefined) {
    return { kind: 'start', executable: only };
  }
  const remembered = ask ? undefined : candidates.find((candidate) => executableKey(candidate) === last);
  return remembered === undefined ? { kind: 'ask' } : { kind: 'start', executable: remembered };
}

// The program a start can build without reading the metadata first: the one the configuration names,
// or, for F5, the program that was started last. A test program that was started last is not taken:
// it may be gone, and building it would then fail instead of asking.
export function namedExecutable(
  launch: { readonly program?: string; readonly test: boolean; readonly ask: boolean },
  last: string | undefined,
): Pick<Executable, 'kind' | 'name'> | undefined {
  if (launch.program !== undefined) {
    return { kind: launch.test ? 'test' : 'program', name: launch.program };
  }
  const prefix = executableKey({ kind: 'program', name: '' });
  return !launch.ask && last?.startsWith(prefix) === true && last.length > prefix.length
    ? { kind: 'program', name: last.slice(prefix.length) }
    : undefined;
}

// What a configuration that names an executable gets when the package has no such one.
export function missingExecutableMessage(metadata: Metadata, named: Pick<Executable, 'kind' | 'name'>): string {
  const candidates = executables(metadata, true);
  return candidates.length === 0
    ? nothingToDebugMessage(metadata.package.name)
    : unknownExecutableMessage(metadata.package.name, named.kind, named.name, candidates);
}

// In fracht's words, from `fracht run` and `fracht test`.
export function noProgramMessage(packageName: string): string {
  return `package \`${packageName}\` has no program to run: add src/main.cpp or src/bin/<name>.cpp to get one; Fracht.toml needs no change.`;
}

export function nothingToDebugMessage(packageName: string): string {
  return `package \`${packageName}\` has no program and no tests to debug: add src/main.cpp, src/bin/<name>.cpp or a source file to tests/ to get one; Fracht.toml needs no change.`;
}

export function unknownExecutableMessage(
  packageName: string,
  kind: ExecutableKind,
  name: string,
  known: readonly Executable[],
): string {
  const what = kind === 'program' ? 'program' : 'test program';
  const names = known.filter((candidate) => candidate.kind === kind).map((candidate) => candidate.name);
  return `package \`${packageName}\` has no ${what} \`${name}\`; its ${what}s: ${names.length === 0 ? 'none' : names.join(', ')}.`;
}

export type MetadataOutcome =
  { readonly ok: true; readonly metadata: Metadata } | { readonly ok: false; readonly message: string };

export function readMetadataResult(directory: string, result: ProcessResult): MetadataOutcome {
  if (result.kind === 'spawn-failed') {
    return { ok: false, message: `\`fracht metadata\` could not be started in ${directory}: ${result.message}.` };
  }
  if (result.exitCode !== 0) {
    const reason = firstLines(result.stderr) ?? `it exited with code ${String(result.exitCode ?? result.signal)}`;
    return { ok: false, message: `\`fracht metadata\` failed in ${directory}: ${reason}` };
  }
  const parsed = parseMetadata(result.stdout);
  return parsed.ok ? parsed : { ok: false, message: `In ${directory}, ${parsed.error.message}.` };
}

export type DocumentOutcome =
  { readonly ok: true; readonly document: MetadataDocument } | { readonly ok: false; readonly message: string };

// Like readMetadataResult, for a directory that may be the top of a workspace without a package.
export function readMetadataDocument(directory: string, result: ProcessResult): DocumentOutcome {
  if (result.kind === 'spawn-failed') {
    return { ok: false, message: `\`fracht metadata\` could not be started in ${directory}: ${result.message}.` };
  }
  if (result.exitCode !== 0) {
    const reason = firstLines(result.stderr) ?? `it exited with code ${String(result.exitCode ?? result.signal)}`;
    return { ok: false, message: `\`fracht metadata\` failed in ${directory}: ${reason}` };
  }
  const parsed = parseMetadataDocument(result.stdout);
  return parsed.ok ? parsed : { ok: false, message: `In ${directory}, ${parsed.error.message}.` };
}

function firstLines(text: string): string | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.length === 0 ? undefined : lines.slice(0, 3).join(' ');
}
