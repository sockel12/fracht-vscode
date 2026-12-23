import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  buildFailedMessage,
  chooseDebugger,
  debugConfiguration,
  debuggerMissingMessage,
  DEBUGGER_INFO,
  DEBUGGERS,
  foreignTargetMessage,
  needsGdbMessage,
  noDebuggerMessage,
  readDebuggerSetting,
  readFrachtLaunch,
  type Debugger,
  type Platform,
} from './core/debugging';
import { findOnPath } from './core/discovery';
import { metadataArgs, runArgs, testBuildStep } from './core/frachtCommands';
import type { Metadata } from './core/metadata';
import type { UserMessage } from './core/messages';
import { joinArguments, splitArguments } from './core/programArguments';
import {
  executables,
  decideProgram,
  findExecutable,
  missingExecutableMessage,
  namedExecutable,
  noProgramMessage,
  nothingToDebugMessage,
  orderByLast,
  readMetadataResult,
  unknownExecutableMessage,
  type Executable,
} from './core/programs';
import type { Selection } from './core/selection';
import type { LaunchStore } from './launchStore';
import type { Notifier } from './notifier';
import type { PackageIndex } from './packageIndex';
import type { RunEnvironments } from './runEnvironments';
import { isExecutableFile, runCommand } from './process';
import type { SelectionStore } from './selectionStore';
import { executeAndWait, type FrachtTasks } from './tasks';

export const DEBUG_TYPE = 'fracht';

const METADATA_TIMEOUT_MILLISECONDS = 30_000;

const UNTRUSTED =
  'fracht runs and debugs no programs in a workspace you do not trust: they would build and run its code. Trust the workspace to use them.';

function error(text: string, actions: UserMessage['actions'] = []): UserMessage {
  return { severity: 'error', text, actions };
}

export class RunAndDebug implements vscode.Disposable, vscode.DebugConfigurationProvider {
  private readonly disposables: { dispose(): unknown }[] = [];
  private readonly platform = currentPlatform();

  constructor(
    private readonly log: vscode.LogOutputChannel,
    private readonly notifier: Notifier,
    private readonly program: () => string | undefined,
    private readonly explainMissingFracht: () => void,
    private readonly packages: PackageIndex,
    private readonly selections: SelectionStore,
    private readonly tasks: FrachtTasks,
    private readonly store: LaunchStore,
    private readonly environments: RunEnvironments,
  ) {
    this.disposables.push(
      vscode.commands.registerCommand('fracht.run', (name?: unknown) => this.run(name)),
      vscode.commands.registerCommand('fracht.runWithArguments', (name?: unknown, text?: unknown) =>
        this.runWithArguments(name, text),
      ),
      vscode.commands.registerCommand('fracht.debug', (name?: unknown, test?: unknown) => this.debug(name, test)),
      vscode.debug.registerDebugConfigurationProvider(DEBUG_TYPE, this),
      vscode.debug.registerDebugConfigurationProvider(
        DEBUG_TYPE,
        { provideDebugConfigurations: (folder) => this.dynamicConfigurations(folder) },
        vscode.DebugConfigurationProviderTriggerKind.Dynamic,
      ),
    );
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private ready(): string | undefined {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage(UNTRUSTED);
      return undefined;
    }
    const program = this.program();
    if (program === undefined) {
      this.explainMissingFracht();
    }
    return program;
  }

  private async metadata(
    program: string,
    directory: string,
    selection: Selection,
    report = true,
  ): Promise<Metadata | undefined> {
    const command = { program, args: metadataArgs(selection) };
    const result = await runCommand(command, METADATA_TIMEOUT_MILLISECONDS, directory);
    const outcome = readMetadataResult(directory, result);
    if (!outcome.ok) {
      if (result.kind === 'exited' && result.stderr.trim() !== '') {
        this.log.error(`fracht metadata in ${directory}:\n${result.stderr.trim()}`);
      }
      if (report) {
        this.notifier.show(error(outcome.message, ['show-output']));
      }
      return undefined;
    }
    return outcome.metadata;
  }

  private async pick(
    directory: string,
    candidates: readonly Executable[],
    verb: string,
    ask = true,
  ): Promise<Executable | undefined> {
    const decision = decideProgram(candidates, this.store.last(directory), ask);
    if (decision.kind === 'start') {
      return decision.executable;
    }
    const ordered = orderByLast(candidates, this.store.last(directory));
    const picked = await vscode.window.showQuickPick(
      ordered.map((executable) => ({
        label: executable.name,
        description: executable.kind === 'program' ? 'program' : 'test program',
        executable,
      })),
      { title: `fracht: ${verb} — which program of ${path.basename(directory)}?` },
    );
    return picked?.executable;
  }

  private async chooseToRun(
    name: unknown,
  ): Promise<{ program: string; directory: string; selection: Selection; executable: Executable } | undefined> {
    const program = this.ready();
    if (program === undefined) {
      return undefined;
    }
    const directory = await this.packages.choose('package');
    if (directory === undefined) {
      return undefined;
    }
    const selection = this.selections.get(directory);
    const metadata = await this.metadata(program, directory, selection);
    if (metadata === undefined) {
      return undefined;
    }
    const programs = executables(metadata, false);
    if (programs.length === 0) {
      this.notifier.show(error(noProgramMessage(metadata.package.name)));
      return undefined;
    }
    let executable: Executable | undefined;
    if (typeof name === 'string') {
      executable = findExecutable(metadata, 'program', name);
      if (executable === undefined) {
        this.notifier.show(error(unknownExecutableMessage(metadata.package.name, 'program', name, programs)));
      }
    } else {
      executable = await this.pick(directory, programs, 'Run');
    }
    if (executable === undefined) {
      return undefined;
    }
    await this.store.setLast(directory, executable);
    return { program, directory, selection, executable };
  }

  private async run(name: unknown): Promise<number | undefined> {
    const chosen = await this.chooseToRun(name);
    return chosen === undefined
      ? undefined
      : this.buildAndRun(chosen, this.store.args(chosen.directory, chosen.executable));
  }

  private async runWithArguments(name: unknown, text: unknown): Promise<number | undefined> {
    const chosen = await this.chooseToRun(name);
    if (chosen === undefined) {
      return undefined;
    }
    const typed =
      typeof text === 'string'
        ? text
        : await vscode.window.showInputBox({
            title: `fracht: Run ${chosen.executable.name} with Arguments`,
            prompt: 'The arguments for the program, as in a shell; nothing is expanded',
            value: joinArguments(this.store.args(chosen.directory, chosen.executable)),
            validateInput: (value) => {
              const split = splitArguments(value);
              return split.ok ? undefined : split.problem;
            },
          });
    if (typed === undefined) {
      return undefined;
    }
    const split = splitArguments(typed);
    if (!split.ok) {
      this.notifier.show(error(`The arguments cannot be read: ${split.problem}`));
      return undefined;
    }
    await this.store.setArgs(chosen.directory, chosen.executable, split.args);
    return this.buildAndRun(chosen, split.args);
  }

  // Build first, so that its problems reach the Problems view; then `fracht run` in a terminal of
  // its own, which finds the build up to date and gives the program the terminal.
  private async buildAndRun(
    chosen: { program: string; directory: string; selection: Selection; executable: Executable },
    args: readonly string[],
  ): Promise<number | undefined> {
    const several = this.packages.packages.length > 1;
    const request = {
      workingDirectory: chosen.directory,
      packageDirectory: chosen.directory,
      selection: chosen.selection,
    };
    const built = await executeAndWait(this.tasks.create(chosen.program, { ...request, command: 'build' }, several));
    if (built !== 0) {
      return built;
    }
    return executeAndWait(
      this.tasks.create(
        chosen.program,
        { ...request, command: 'run', extraArgs: runArgs(chosen.executable.name, args) },
        several,
      ),
    );
  }

  private async debug(name: unknown, test: unknown): Promise<boolean> {
    if (this.ready() === undefined) {
      return false;
    }
    const directory = await this.packages.choose('package');
    if (directory === undefined) {
      return false;
    }
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(directory));
    const configuration: vscode.DebugConfiguration = {
      type: DEBUG_TYPE,
      request: 'launch',
      name: typeof name === 'string' ? `Debug ${name}` : 'fracht: Debug',
      package: folder === undefined ? directory : path.relative(folder.uri.fsPath, directory) || '.',
      ...(typeof name === 'string' ? { program: name, test: test === true } : { ask: true }),
    };
    return vscode.debug.startDebugging(folder, configuration);
  }

  provideDebugConfigurations(): vscode.DebugConfiguration[] {
    return [{ type: DEBUG_TYPE, request: 'launch', name: 'fracht: Debug' }];
  }

  private async dynamicConfigurations(
    folder: vscode.WorkspaceFolder | undefined,
  ): Promise<vscode.DebugConfiguration[]> {
    const program = this.program();
    if (program === undefined || !vscode.workspace.isTrusted || folder === undefined) {
      return [];
    }
    const configurations: vscode.DebugConfiguration[] = [];
    for (const directory of this.packages.packages.filter(
      (candidate) => vscode.workspace.getWorkspaceFolder(vscode.Uri.file(candidate)) === folder,
    )) {
      const result = readMetadataResult(
        directory,
        await runCommand({ program, args: metadataArgs({ profile: 'dev' }) }, METADATA_TIMEOUT_MILLISECONDS, directory),
      );
      if (!result.ok) {
        continue;
      }
      const relative = path.relative(folder.uri.fsPath, directory) || '.';
      for (const executable of executables(result.metadata, true)) {
        configurations.push({
          type: DEBUG_TYPE,
          request: 'launch',
          name: `Debug ${executable.kind === 'test' ? 'test ' : ''}${executable.name}${relative === '.' ? '' : ` (${relative})`}`,
          program: executable.name,
          test: executable.kind === 'test',
          package: relative,
        });
      }
    }
    return configurations;
  }

  async resolveDebugConfiguration(
    folder: vscode.WorkspaceFolder | undefined,
    configuration: vscode.DebugConfiguration,
  ): Promise<vscode.DebugConfiguration | undefined | null> {
    const program = this.ready();
    if (program === undefined) {
      return undefined;
    }
    const parsed = readFrachtLaunch(configuration);
    if (!parsed.ok) {
      this.notifier.show(
        error(`The debug configuration "${configuration.name}" of type fracht cannot be used: ${parsed.problem}.`),
      );
      return null;
    }
    const launch = parsed.launch;
    const directory =
      launch.package === undefined
        ? await this.packages.choose('package')
        : path.resolve(folder?.uri.fsPath ?? this.packages.current ?? '', launch.package);
    if (directory === undefined) {
      return undefined;
    }
    if (!this.packages.packages.includes(directory)) {
      this.notifier.show(
        error(
          `The debug configuration "${configuration.name}" names the package ${directory}, which has no Fracht.toml. Correct "package" in launch.json; it is relative to the workspace folder.`,
        ),
      );
      return null;
    }
    const stored = this.selections.get(directory);
    const target = launch.target ?? stored.target;
    const selection: Selection = {
      profile: launch.profile ?? stored.profile,
      ...(target === undefined ? {} : { target }),
    };
    if (selection.target !== undefined) {
      this.notifier.show(error(foreignTargetMessage(selection.target)));
      return undefined;
    }

    const chosenDebugger = this.chooseDebugger();
    if (chosenDebugger === undefined) {
      return undefined;
    }

    // One `fracht metadata` for a start when the program is known without it: it is read after the
    // build, so that what a Conan install in the build adds to the run environment is in it.
    let metadata: Metadata | undefined;
    let built: Executable | undefined;
    const named = namedExecutable(launch, this.store.last(directory));
    if (named !== undefined) {
      if (!(await this.build(program, directory, selection, named))) {
        // A name the package does not have fails the build of a test program; say that instead.
        const failed = await this.metadata(program, directory, selection, false);
        if (failed !== undefined && findExecutable(failed, named.kind, named.name) === undefined) {
          this.notifier.show(error(missingExecutableMessage(failed, named)));
        } else {
          this.buildFailed(named);
        }
        return undefined;
      }
      metadata = await this.metadata(program, directory, selection);
      if (metadata === undefined) {
        return undefined;
      }
      built = findExecutable(metadata, named.kind, named.name);
      if (built === undefined && launch.program !== undefined) {
        this.notifier.show(error(missingExecutableMessage(metadata, named)));
        return undefined;
      }
    }
    if (built === undefined) {
      const before = metadata ?? (await this.metadata(program, directory, selection));
      if (before === undefined) {
        return undefined;
      }
      const candidates = executables(before, true);
      if (candidates.length === 0) {
        this.notifier.show(error(nothingToDebugMessage(before.package.name)));
        return undefined;
      }
      const executable = await this.pick(directory, candidates, 'Debug', launch.ask);
      if (executable === undefined) {
        return undefined;
      }
      await this.store.setLast(directory, executable);
      if (!(await this.build(program, directory, selection, executable))) {
        this.buildFailed(executable);
        return undefined;
      }
      metadata = await this.metadata(program, directory, selection);
      built = metadata === undefined ? undefined : findExecutable(metadata, executable.kind, executable.name);
    } else {
      await this.store.setLast(directory, built);
    }
    if (built === undefined) {
      return undefined;
    }
    const resolved = debugConfiguration(
      {
        name: launch.name ?? `Debug ${built.name}`,
        program: built.path,
        args: launch.args ?? this.store.args(directory, built),
        cwd: launch.cwd ?? directory,
        env: launch.env,
      },
      chosenDebugger,
      this.platform,
    );
    this.log.info(`Debugging with ${DEBUGGER_INFO[chosenDebugger].title}: ${JSON.stringify(resolved)}`);
    return { ...resolved, ...this.environments.reserve(metadata?.runEnvironment) };
  }

  private async build(
    program: string,
    directory: string,
    selection: Selection,
    executable: Pick<Executable, 'kind' | 'name'>,
  ): Promise<boolean> {
    const several = this.packages.packages.length > 1;
    const task =
      executable.kind === 'program'
        ? this.tasks.create(
            program,
            { command: 'build', workingDirectory: directory, packageDirectory: directory, selection },
            several,
          )
        : this.tasks.createSteps(program, `build test ${executable.name}`, directory, [
            testBuildStep(selection, executable.name),
          ]);
    return (await executeAndWait(task)) === 0;
  }

  private buildFailed(executable: Pick<Executable, 'kind'>): void {
    this.notifier.show(
      error(buildFailedMessage(executable.kind === 'program' ? 'fracht build' : 'fracht test --no-run')),
    );
  }

  private chooseDebugger(): Debugger | undefined {
    return chooseInstalledDebugger(this.notifier, this.platform);
  }
}

export function currentPlatform(): Platform {
  return process.platform === 'darwin' ? 'darwin' : 'linux';
}

// The debugger that fracht.debug.debugger and the installed extensions give; when there is none,
// a message says what to install.
export function chooseInstalledDebugger(notifier: Notifier, platform: Platform): Debugger | undefined {
  const installed = new Set(
    DEBUGGERS.filter((name) => vscode.extensions.getExtension(DEBUGGER_INFO[name].extension) !== undefined),
  );
  const setting = readDebuggerSetting(vscode.workspace.getConfiguration('fracht').get<unknown>('debug.debugger'));
  const hasGdb = findOnPath('gdb', process.env.PATH, isExecutableFile) !== undefined;
  const choice = chooseDebugger(setting, installed, platform, hasGdb);
  switch (choice.kind) {
    case 'chosen':
      return choice.debugger;
    case 'none-installed':
      notifier.show(error(noDebuggerMessage(), ['show-debuggers']));
      return undefined;
    case 'not-installed':
      notifier.show(error(debuggerMissingMessage(choice.wanted), ['show-debuggers', 'open-debugger-setting']));
      return undefined;
    case 'needs-gdb':
      notifier.show(error(needsGdbMessage(), ['show-debuggers', 'open-debugger-setting']));
      return undefined;
  }
}
