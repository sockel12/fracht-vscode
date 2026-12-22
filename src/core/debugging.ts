import { checkTarget, type Profile } from './selection';

export const DEBUGGERS = ['codelldb', 'cpptools', 'lldb-dap'] as const;

export type Debugger = (typeof DEBUGGERS)[number];

export type DebuggerSetting = Debugger | 'auto';

export type Platform = 'darwin' | 'linux';

interface DebuggerInfo {
  readonly extension: string;
  readonly title: string;
  readonly type: string;
}

export const DEBUGGER_INFO: Readonly<Record<Debugger, DebuggerInfo>> = {
  codelldb: { extension: 'vadimcn.vscode-lldb', title: 'CodeLLDB', type: 'lldb' },
  cpptools: { extension: 'ms-vscode.cpptools', title: 'C/C++', type: 'cppdbg' },
  'lldb-dap': { extension: 'llvm-vs-code-extensions.lldb-dap', title: 'LLDB DAP', type: 'lldb-dap' },
};

// On macOS, CodeLLDB first: it brings its own LLDB. Many install C/C++ for IntelliSense alone, and
// it cannot give the program a terminal there (lldb-mi), so lldb-dap, which can, comes before it.
// On Linux, GCC is the usual compiler and gdb reads its debug information; CodeLLDB's own LLDB 22
// crashes listing the variables of a googletest test built with GCC (CodeLLDB 1.12.3, Ubuntu 24.04
// and 26.04), so it comes last. C/C++ is taken only with gdb in PATH.
export function autoOrder(platform: Platform): readonly Debugger[] {
  return platform === 'darwin' ? ['codelldb', 'lldb-dap', 'cpptools'] : ['cpptools', 'lldb-dap', 'codelldb'];
}

export function readDebuggerSetting(value: unknown): DebuggerSetting {
  return DEBUGGERS.find((name) => name === value) ?? 'auto';
}

export type DebuggerChoice =
  | { readonly kind: 'chosen'; readonly debugger: Debugger }
  | { readonly kind: 'none-installed' }
  | { readonly kind: 'not-installed'; readonly wanted: Debugger }
  | { readonly kind: 'needs-gdb' };

export function chooseDebugger(
  setting: DebuggerSetting,
  installed: ReadonlySet<Debugger>,
  platform: Platform,
  hasGdb: boolean,
): DebuggerChoice {
  // fracht's configuration names no gdb, so C/C++ takes the one in PATH and fails without it.
  const usable = (candidate: Debugger): boolean => candidate !== 'cpptools' || platform === 'darwin' || hasGdb;
  const chosen = (candidate: Debugger): DebuggerChoice =>
    usable(candidate) ? { kind: 'chosen', debugger: candidate } : { kind: 'needs-gdb' };
  if (setting !== 'auto') {
    return installed.has(setting) ? chosen(setting) : { kind: 'not-installed', wanted: setting };
  }
  const order = autoOrder(platform).filter((candidate) => installed.has(candidate));
  const found = order.find(usable) ?? order[0];
  return found === undefined ? { kind: 'none-installed' } : chosen(found);
}

export interface DebugLaunch {
  readonly name: string;
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export type DebugConfiguration = Readonly<Record<string, unknown>> & {
  readonly type: string;
  readonly request: 'launch';
  readonly name: string;
};

// The field of a debug configuration that gets fracht's run environment, added after VS Code has
// substituted its variables: the values come from manifests of dependencies and must reach the
// program as they are. A name that the configuration has already keeps its value. Nothing is
// returned when fracht has no variables.
export function runEnvironmentFields(
  configuration: Readonly<Record<string, unknown>>,
  fracht: Readonly<Record<string, string>>,
): Readonly<Record<string, unknown>> {
  const entries = Object.entries(fracht);
  if (entries.length === 0) {
    return {};
  }
  if (configuration.type === DEBUGGER_INFO.cpptools.type) {
    const environment: unknown = configuration.environment;
    const existing: unknown[] = Array.isArray(environment) ? environment : [];
    const own = new Set(existing.map((entry) => field(entry, 'name')));
    return {
      environment: [
        ...entries.filter(([name]) => !own.has(name)).map(([name, value]) => ({ name, value })),
        ...existing,
      ],
    };
  }
  const env = configuration.env;
  const existing = typeof env === 'object' && env !== null && !Array.isArray(env) ? env : {};
  return { env: { ...fracht, ...existing } };
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? new Map<string, unknown>(Object.entries(value)).get(key)
    : undefined;
}

// Sources, for what goes where:
// CodeLLDB: https://github.com/vadimcn/codelldb/blob/master/MANUAL.md (`terminal`, `env`)
// C/C++: https://code.visualstudio.com/docs/cpp/launch-json-reference (`MIMode`, `environment`,
//   `externalConsole`: on macOS, lldb-mi has no integrated terminal; false puts the output in the
//   Debug Console, without input)
// lldb-dap: https://github.com/llvm/llvm-project/blob/main/lldb/tools/lldb-dap/README.md
//   (`env` as an object; `console` from lldb-dap 21, which older ones ignore and so leave the program
//   in the Debug Console without input; `runInTerminal: true` works in all of them, and from 21 on
//   is read as `console: "integratedTerminal"`. Its version cannot be asked before it starts.)
export function debugConfiguration(launch: DebugLaunch, chosen: Debugger, platform: Platform): DebugConfiguration {
  const common = {
    type: DEBUGGER_INFO[chosen].type,
    request: 'launch' as const,
    name: launch.name,
    program: launch.program,
    args: [...launch.args],
    cwd: launch.cwd,
  };
  switch (chosen) {
    case 'codelldb':
      return { ...common, env: { ...launch.env }, terminal: 'integrated' };
    case 'lldb-dap':
      return { ...common, env: { ...launch.env }, console: 'integratedTerminal', runInTerminal: true };
    case 'cpptools': {
      const environment = Object.entries(launch.env).map(([name, value]) => ({ name, value }));
      return platform === 'darwin'
        ? { ...common, environment, MIMode: 'lldb', externalConsole: false }
        : {
            ...common,
            environment,
            MIMode: 'gdb',
            externalConsole: false,
            setupCommands: [
              { description: 'Enable pretty-printing for gdb', text: '-enable-pretty-printing', ignoreFailures: true },
            ],
          };
    }
  }
}

// A configuration of type `fracht`, from launch.json, a command or F5.
export interface FrachtLaunch {
  readonly name?: string;
  readonly program?: string;
  readonly test: boolean;
  readonly ask: boolean;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly env: Readonly<Record<string, string>>;
  readonly profile?: Profile;
  readonly target?: string;
  readonly package?: string;
}

export type FrachtLaunchResult =
  { readonly ok: true; readonly launch: FrachtLaunch } | { readonly ok: false; readonly problem: string };

class LaunchFieldError extends Error {}

export function readFrachtLaunch(value: unknown): FrachtLaunchResult {
  if (typeof value !== 'object' || value === null) {
    return { ok: false, problem: 'it is not an object' };
  }
  const fields = new Map<string, unknown>(Object.entries(value));
  const fail = (key: string, expected: string): never => {
    throw new LaunchFieldError(`\`${key}\` is ${JSON.stringify(fields.get(key))}, not ${expected}`);
  };
  const text = (key: string): { [key]?: string } => {
    const field = fields.get(key);
    return field === undefined ? {} : typeof field === 'string' ? { [key]: field } : fail(key, 'a string');
  };
  try {
    const test = fields.get('test') ?? false;
    const ask = fields.get('ask') === true;
    const args = fields.get('args');
    const env = fields.get('env');
    const profile = fields.get('profile');
    const target = fields.get('target');
    if (typeof test !== 'boolean') {
      fail('test', 'true or false');
    }
    if (args !== undefined && (!Array.isArray(args) || !args.every((arg) => typeof arg === 'string'))) {
      fail('args', 'a list of strings');
    }
    const variables =
      env === undefined
        ? []
        : typeof env === 'object' && env !== null && !Array.isArray(env)
          ? Object.entries(env)
          : [];
    if (
      (env !== undefined && (typeof env !== 'object' || env === null || Array.isArray(env))) ||
      !variables.every((entry): entry is [string, string] => typeof entry[1] === 'string')
    ) {
      fail('env', 'an object of strings');
    }
    if (profile !== undefined && profile !== 'dev' && profile !== 'release') {
      fail('profile', '"dev" or "release"');
    }
    if (target !== undefined && (typeof target !== 'string' || checkTarget(target) !== undefined)) {
      fail('target', 'a target triple');
    }
    return {
      ok: true,
      launch: {
        ...text('name'),
        ...text('program'),
        ...text('cwd'),
        ...text('package'),
        test: test === true,
        ask,
        env: Object.fromEntries(variables.filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
        ...(typeof target === 'string' ? { target: target.trim() } : {}),
        ...(Array.isArray(args) ? { args: args.filter((arg): arg is string => typeof arg === 'string') } : {}),
        ...(profile === 'dev' || profile === 'release' ? { profile } : {}),
      },
    };
  } catch (error) {
    if (error instanceof LaunchFieldError) {
      return { ok: false, problem: error.message };
    }
    throw error;
  }
}

export function describeDebuggers(): string {
  const [first, second, third] = DEBUGGERS.map(
    (name) => `${DEBUGGER_INFO[name].title} (${DEBUGGER_INFO[name].extension})`,
  );
  return `${first ?? ''}, ${second ?? ''} or ${third ?? ''}`;
}

// The Extensions view, searching for the three.
export const DEBUGGER_SEARCH = DEBUGGERS.map((name) => `@id:${DEBUGGER_INFO[name].extension}`).join(' ');

export function noDebuggerMessage(): string {
  return `No debugger for C++ is installed. fracht debugs with the extension ${describeDebuggers()}; install one of them and start again.`;
}

export function debuggerMissingMessage(wanted: Debugger): string {
  const info = DEBUGGER_INFO[wanted];
  return `The setting fracht.debug.debugger asks for ${info.title} (${info.extension}), which is not installed. Install it, or set fracht.debug.debugger to auto to use another debugger.`;
}

export function needsGdbMessage(): string {
  return `${DEBUGGER_INFO.cpptools.title} (${DEBUGGER_INFO.cpptools.extension}) debugs with gdb on Linux, and no program named gdb is in PATH. Install gdb, or install CodeLLDB or LLDB DAP and set fracht.debug.debugger to auto.`;
}

export function foreignTargetMessage(target: string): string {
  return `fracht does not debug a program built for the target ${target}: it runs on a machine of that target, and the debugger starts programs on this one. Select no target with "fracht: Select Target" to debug it here.`;
}

export function buildFailedMessage(what: string): string {
  return `${what} failed, so the debugger was not started. The errors are in the Problems view and the terminal.`;
}
