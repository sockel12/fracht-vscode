import type { ProblemKind } from './problems';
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
export const INPUT_COMMANDS = ['add', 'remove', 'new', 'init', 'run'] as const;

export type FrachtCommand = TaskCommand | (typeof INPUT_COMMANDS)[number];

export type TaskGroupKind = 'build' | 'test' | 'clean';

interface TaskCommandInfo {
  readonly label: string;
  readonly args: readonly string[];
  readonly profile: boolean;
  readonly target: boolean;
  readonly group?: TaskGroupKind;
}

const INFO: Record<FrachtCommand, TaskCommandInfo> = {
  build: { label: 'build', args: ['build'], profile: true, target: true, group: 'build' },
  test: { label: 'test', args: ['test'], profile: true, target: true, group: 'test' },
  clean: { label: 'clean', args: ['clean'], profile: false, target: false, group: 'clean' },
  fmt: { label: 'format', args: ['fmt'], profile: false, target: false },
  'fmt-check': {
    label: 'check formatting',
    args: ['fmt', '--check'],
    profile: false,
    target: false,
  },
  tidy: { label: 'lint', args: ['tidy'], profile: true, target: true },
  compdb: { label: 'write compile commands', args: ['compdb'], profile: true, target: true },
  doctor: { label: 'doctor', args: ['doctor'], profile: false, target: true },
  fetch: { label: 'fetch', args: ['fetch'], profile: false, target: false },
  update: { label: 'update', args: ['update'], profile: false, target: false },
  tree: { label: 'dependency tree', args: ['tree'], profile: false, target: false },
  vendor: { label: 'vendor', args: ['vendor'], profile: false, target: false },
  package: { label: 'package', args: ['package'], profile: false, target: false },
  add: { label: 'add a dependency', args: ['add'], profile: false, target: false },
  remove: { label: 'remove a dependency', args: ['remove'], profile: false, target: false },
  new: { label: 'new package', args: ['new'], profile: false, target: false },
  init: { label: 'init', args: ['init'], profile: false, target: false },
  run: { label: 'run', args: ['run'], profile: true, target: true },
};

// In a workspace, these act on one member; the others on every member of the directory they run in.
export function actsOnOneMember(command: FrachtCommand): boolean {
  return command === 'add' || command === 'remove' || command === 'package';
}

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

// One fracht command of a task. With `messages`, it runs with --message-format json and its
// problems go into that set; without, its output goes to the terminal as it is.
export interface RunStep {
  readonly args: readonly string[];
  readonly messages?: { readonly kind: ProblemKind; readonly source: string };
  readonly environment?: Readonly<Record<string, string>>;
}

const MESSAGE_FORMAT = ['--message-format', 'json'];

// The options of `fracht test` that take a value; everything else that does not start with `-` is
// the filter.
const TEST_OPTIONS_WITH_VALUE = new Set(['-j', '--jobs', '--target', '--test', '-C', '--directory']);

// What of the arguments of `fracht test` also fits `fracht test --no-run`: neither a filter nor
// arguments after `--` do.
export function testBuildArgs(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (arg === '--') {
      break;
    }
    if (!arg.startsWith('-')) {
      continue;
    }
    kept.push(arg);
    const value = args[index + 1];
    if (TEST_OPTIONS_WITH_VALUE.has(arg) && value !== undefined) {
      kept.push(value);
      index++;
    }
  }
  return kept;
}

// googletest leaves out its colors when it writes to a pipe, as it does in these tasks.
const GTEST_COLOR = { GTEST_COLOR: 'yes' };

// The commands a task runs, for the commands whose problems come from fracht's JSON messages;
// undefined for the others, which run as they are. `fracht test` gives no JSON while the tests
// write to standard output, so its task first builds the tests with JSON and then runs them.
export function messageSteps(
  command: FrachtCommand,
  selection: Selection,
  extra: readonly string[] = [],
  color = true,
): RunStep[] | undefined {
  const options = selectionArgs(command, selection);
  switch (command) {
    case 'build':
      return [
        {
          args: ['build', ...MESSAGE_FORMAT, ...options, ...extra],
          messages: { kind: 'build', source: 'fracht build' },
        },
      ];
    case 'tidy':
      return [
        { args: ['tidy', ...MESSAGE_FORMAT, ...options, ...extra], messages: { kind: 'lint', source: 'clang-tidy' } },
      ];
    case 'test':
      return [
        {
          args: ['test', '--no-run', ...MESSAGE_FORMAT, ...options, ...testBuildArgs(extra)],
          messages: { kind: 'build', source: 'fracht test' },
        },
        { args: taskArgs(command, selection, extra), ...(color ? { environment: GTEST_COLOR } : {}) },
      ];
    default:
      return undefined;
  }
}

// Builds the test programs: for the debugger one of them, for the Testing view all of them.
export function testBuildStep(selection: Selection, testName?: string): RunStep {
  return {
    args: [
      'test',
      '--no-run',
      ...MESSAGE_FORMAT,
      ...selectionArgs('test', selection),
      ...(testName === undefined ? [] : ['--test', testName]),
    ],
    messages: { kind: 'build', source: 'fracht test' },
  };
}

// The arguments after `fracht run` and the selection: `--bin` also with one program, so that the
// task names what it runs.
export function runArgs(programName: string, programArgs: readonly string[]): string[] {
  return ['--bin', programName, ...(programArgs.length === 0 ? [] : ['--', ...programArgs])];
}

export function metadataArgs(selection: Selection): string[] {
  return [
    'metadata',
    ...(selection.profile === 'release' ? ['--release'] : []),
    ...(selection.target === undefined ? [] : ['--target', selection.target]),
  ];
}

// What the background refresh of compile_commands.json runs. --offline: nobody asked for it, so it
// must not download anything; a dependency that is not on the machine yet makes it fail quietly.
// --locked, when there is a Fracht.lock: the refresh runs while the user edits the manifest, and
// offline it would lock what the cached index knows, which can be older than what a build locks.
// A package without one gets its first Fracht.lock this way.
export function backgroundCompdbArgs(selection: Selection, lockfileExists: boolean): string[] {
  return ['compdb', ...selectionArgs('compdb', selection), '--offline', ...(lockfileExists ? ['--locked'] : [])];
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
