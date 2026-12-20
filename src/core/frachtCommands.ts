import { checkTarget, type Selection } from './selection';

// The fracht commands the extension runs as tasks without asking for input.
export const TASK_COMMANDS = [
  'build',
  'test',
  'clean',
  'fmt',
  'fmt-check',
  'tidy',
  'compdb',
  'doctor',
  'fetch',
  'update',
  'tree',
  'vendor',
  'package',
] as const;

export type TaskCommand = (typeof TASK_COMMANDS)[number];

// Commands that need input first; they run as tasks too, but are not offered in the task list.
export const INPUT_COMMANDS = ['add', 'remove', 'new', 'init'] as const;

export type FrachtCommand = TaskCommand | (typeof INPUT_COMMANDS)[number];

export type TaskGroupKind = 'build' | 'test' | 'clean';

interface TaskCommandInfo {
  readonly label: string;
  readonly args: readonly string[];
  readonly profile: boolean;
  readonly target: boolean;
  readonly compilerMessages: boolean;
  readonly group?: TaskGroupKind;
}

const INFO: Record<FrachtCommand, TaskCommandInfo> = {
  build: { label: 'build', args: ['build'], profile: true, target: true, compilerMessages: true, group: 'build' },
  test: { label: 'test', args: ['test'], profile: true, target: true, compilerMessages: true, group: 'test' },
  clean: { label: 'clean', args: ['clean'], profile: false, target: false, compilerMessages: false, group: 'clean' },
  fmt: { label: 'format', args: ['fmt'], profile: false, target: false, compilerMessages: false },
  'fmt-check': {
    label: 'check formatting',
    args: ['fmt', '--check'],
    profile: false,
    target: false,
    compilerMessages: true,
  },
  tidy: { label: 'lint', args: ['tidy'], profile: true, target: true, compilerMessages: true },
  compdb: { label: 'write compile commands', args: ['compdb'], profile: true, target: true, compilerMessages: false },
  doctor: { label: 'doctor', args: ['doctor'], profile: false, target: true, compilerMessages: false },
  fetch: { label: 'fetch', args: ['fetch'], profile: false, target: false, compilerMessages: false },
  update: { label: 'update', args: ['update'], profile: false, target: false, compilerMessages: false },
  tree: { label: 'dependency tree', args: ['tree'], profile: false, target: false, compilerMessages: false },
  vendor: { label: 'vendor', args: ['vendor'], profile: false, target: false, compilerMessages: false },
  package: { label: 'package', args: ['package'], profile: false, target: false, compilerMessages: false },
  add: { label: 'add a dependency', args: ['add'], profile: false, target: false, compilerMessages: false },
  remove: { label: 'remove a dependency', args: ['remove'], profile: false, target: false, compilerMessages: false },
  new: { label: 'new package', args: ['new'], profile: false, target: false, compilerMessages: false },
  init: { label: 'init', args: ['init'], profile: false, target: false, compilerMessages: false },
};

export function isFrachtCommand(value: unknown): value is FrachtCommand {
  return (
    typeof value === 'string' &&
    (TASK_COMMANDS.some((command) => command === value) || INPUT_COMMANDS.some((command) => command === value))
  );
}

export function taskCommandInfo(command: FrachtCommand): TaskCommandInfo {
  return INFO[command];
}

export function selectionArgs(command: FrachtCommand, selection: Selection): string[] {
  const info = INFO[command];
  return [
    ...(info.profile && selection.profile === 'release' ? ['--release'] : []),
    ...(info.target && selection.target !== undefined ? ['--target', selection.target] : []),
  ];
}

export function taskArgs(command: FrachtCommand, selection: Selection, extra: readonly string[] = []): string[] {
  return [...INFO[command].args, ...selectionArgs(command, selection), ...extra];
}

// What the background refresh of compile_commands.json runs. --offline: nobody asked for it, so it
// must not download anything; a dependency that is not on the machine yet makes it fail quietly.
export function backgroundCompdbArgs(selection: Selection): string[] {
  return ['compdb', ...selectionArgs('compdb', selection), '--offline'];
}

const PACKAGE_NAME = /^[a-z][a-z0-9_-]{0,63}$/;

export function checkPackageName(text: string): string | undefined {
  return PACKAGE_NAME.test(text.trim())
    ? undefined
    : 'A package name has lowercase letters, digits, "-" and "_", starts with a letter and has at most 64 characters.';
}

// The arguments after `fracht add`.
export function addArgs(name: string, requirement: string, dev: boolean): string[] {
  const trimmed = requirement.trim();
  return [trimmed === '' ? name.trim() : `${name.trim()}@${trimmed}`, ...(dev ? ['--dev'] : [])];
}

// The arguments after `fracht new`.
export function newArgs(name: string, library: boolean): string[] {
  return [name.trim(), ...(library ? ['--lib'] : [])];
}

export interface TaskDefinitionFields {
  readonly command: FrachtCommand;
  readonly args: readonly string[];
  readonly profile?: 'dev' | 'release';
  readonly target?: string;
  readonly package?: string;
}

// Reads the fields of a task of type `fracht` from tasks.json; undefined if they do not fit.
export function readTaskDefinition(value: unknown): TaskDefinitionFields | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const fields = new Map<string, unknown>(Object.entries(value));
  const command = fields.get('command');
  const args = fields.get('args') ?? [];
  const profile = fields.get('profile');
  const target = fields.get('target');
  const directory = fields.get('package');
  if (!isFrachtCommand(command) || !Array.isArray(args) || !args.every((arg) => typeof arg === 'string')) {
    return undefined;
  }
  if (profile !== undefined && profile !== 'dev' && profile !== 'release') {
    return undefined;
  }
  if (target !== undefined && (typeof target !== 'string' || checkTarget(target) !== undefined)) {
    return undefined;
  }
  if (directory !== undefined && typeof directory !== 'string') {
    return undefined;
  }
  return {
    command,
    args: args.filter((arg): arg is string => typeof arg === 'string'),
    ...(profile === undefined ? {} : { profile }),
    ...(target === undefined ? {} : { target: target.trim() }),
    ...(directory === undefined ? {} : { package: directory }),
  };
}
