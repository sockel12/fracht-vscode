import * as os from 'node:os';
import * as vscode from 'vscode';
import { describeCommand, type Command } from './core/command';
import {
  classifyVersionProbe,
  findOnPath,
  parsePathSetting,
  versionCommand,
  type FrachtStatus,
} from './core/discovery';
import { serverGaveUpMessage, serverStartFailedMessage, statusMessage, type UserMessage } from './core/messages';
import { frachtHome, isServedFile, servedFilePatterns, type FilePattern } from './core/servedFiles';
import { summarize, type ServerState } from './core/statusSummary';
import { BuildProblems } from './buildProblems';
import { FrachtCommands } from './commands';
import { CompileCommands } from './compileCommands';
import { editorDocumentSelector, LanguageServer } from './languageServer';
import { MessageTasks } from './messageTasks';
import { LaunchStore } from './launchStore';
import { PackageIndex } from './packageIndex';
import { RunAndDebug } from './runAndDebug';
import { RunEnvironments } from './runEnvironments';
import { SelectionStatus } from './selectionStatus';
import { SelectionStore } from './selectionStore';
import { TestExplorer, type TestsApi } from './testExplorer';
import { FrachtTasks, TASK_TYPE } from './tasks';
import { Notifier, RESTART_COMMAND } from './notifier';
import { isExecutableFile, runCommand } from './process';

const VERSION_TIMEOUT_MILLISECONDS = 10_000;

export interface Snapshot {
  readonly fracht: FrachtStatus | undefined;
  readonly server: ServerState;
  readonly messages: readonly string[];
  readonly checks: number;
  readonly packages: readonly string[];
  readonly targets: readonly string[];
  readonly workspaces: readonly {
    readonly directory: string;
    readonly virtual: boolean;
    readonly members: readonly string[];
  }[];
  readonly currentPackage: string | undefined;
  readonly selectionStatus: string | undefined;
  readonly compileCommandsRuns: number;
  readonly compileCommandsFailures: Readonly<Record<string, string>>;
  readonly lastTaskOutput: string;
}

// What `activate` returns. The integration tests read it; nothing else should rely on it.
export interface FrachtApi {
  snapshot(): Snapshot;
  dependencyNames(packageDirectory: string): Promise<string[]>;
  tests(): TestsApi;
}

export class FrachtExtension implements vscode.Disposable {
  private readonly log: vscode.LogOutputChannel;
  private readonly notifier: Notifier;
  private readonly server: LanguageServer;
  private readonly statusItem: vscode.LanguageStatusItem;
  private readonly packages: PackageIndex;
  private readonly compileCommands: CompileCommands;
  private readonly selectionStatus: SelectionStatus;
  private readonly commands: FrachtCommands;
  private readonly messageTasks: MessageTasks;
  private readonly tests: TestExplorer;
  private readonly files: readonly FilePattern[];
  private readonly workingDirectory: string | undefined;
  private readonly disposables: { dispose(): unknown }[] = [];
  private readonly held = new Map<'status' | 'server', UserMessage>();
  private status: FrachtStatus | undefined;
  private checks = 0;
  private disposed = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(workspaceState: vscode.Memento) {
    this.log = vscode.window.createOutputChannel('fracht', { log: true });
    this.notifier = new Notifier(this.log);
    this.server = new LanguageServer(this.log, {
      stateChanged: (state) => {
        if (state === 'running') {
          this.held.delete('server');
        }
        this.updateStatusItem();
      },
      gaveUp: (crashes, windowMinutes) => {
        this.report('server', serverGaveUpMessage(crashes, windowMinutes));
      },
      startFailed: (command: Command, reason) => {
        this.report('server', serverStartFailedMessage(command.program, reason));
      },
    });
    this.workingDirectory = vscode.workspace.workspaceFolders?.find((folder) => folder.uri.scheme === 'file')?.uri
      .fsPath;
    const home = frachtHome(process.env, this.workingDirectory ?? os.homedir());
    this.files = servedFilePatterns(home);
    this.statusItem = vscode.languages.createLanguageStatusItem('fracht.status', editorDocumentSelector(this.files));
    this.statusItem.name = 'fracht';
    this.updateStatusItem();

    const program = (): string | undefined => (this.status?.kind === 'ready' ? this.status.program : undefined);
    this.packages = new PackageIndex(this.log, this.notifier, program, () =>
      this.status?.kind === 'ready' ? this.status.version : undefined,
    );
    const selections = new SelectionStore(workspaceState, (directory) => this.packages.selectionDirectory(directory));
    this.compileCommands = new CompileCommands(this.log, program, this.packages, selections, workspaceState);
    this.selectionStatus = new SelectionStatus(this.packages, selections, this.compileCommands);
    const problems = new BuildProblems(this.packages);
    // The language server reports a mistake in these files as you type; a build would report it again.
    const checkedLive = (file: string): boolean => isServedFile(file, home) && this.server.currentState === 'running';
    this.messageTasks = new MessageTasks(this.log, problems, checkedLive);
    const tasks = new FrachtTasks(program, this.packages, selections, this.messageTasks);
    this.commands = new FrachtCommands(
      program,
      () => {
        this.explainMissingFracht();
      },
      this.packages,
      selections,
      tasks,
    );
    const environments = new RunEnvironments();
    const runAndDebug = new RunAndDebug(
      this.log,
      this.notifier,
      program,
      () => {
        this.explainMissingFracht();
      },
      this.packages,
      selections,
      tasks,
      new LaunchStore(workspaceState),
      environments,
    );
    this.tests = new TestExplorer(this.log, this.notifier, program, this.packages, selections, tasks, environments);

    this.disposables.push(
      this.log,
      this.statusItem,
      this.server,
      this.packages,
      selections,
      this.compileCommands,
      this.selectionStatus,
      problems,
      this.messageTasks,
      this.commands,
      environments,
      runAndDebug,
      this.tests,
      vscode.tasks.registerTaskProvider(TASK_TYPE, tasks),
      vscode.commands.registerCommand(RESTART_COMMAND, () => this.restart()),
      this.packages.onDidChange(() => {
        this.releaseHeld();
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('fracht.path')) {
          this.log.info('The setting fracht.path changed.');
          void this.enqueueRefresh();
        }
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        this.log.info('The workspace is trusted now; its value of fracht.path counts.');
        void this.enqueueRefresh();
        this.compileCommands.refreshMissing();
      }),
    );
    void this.packages.scan();
    void this.enqueueRefresh();
  }

  readonly api: FrachtApi = {
    snapshot: () => ({
      fracht: this.status,
      server: this.server.currentState,
      messages: [...this.notifier.shownMessages],
      checks: this.checks,
      packages: this.packages.packages,
      targets: this.packages.targets,
      workspaces: this.packages.workspaces.map((workspace) => ({
        directory: workspace.directory,
        virtual: workspace.virtual,
        members: workspace.members.map((member) => member.name),
      })),
      currentPackage: this.packages.current,
      selectionStatus: this.selectionStatus.text,
      compileCommandsRuns: this.compileCommands.state.runs,
      compileCommandsFailures: Object.fromEntries(this.compileCommands.state.failures),
      lastTaskOutput: this.messageTasks.lastOutput,
    }),
    dependencyNames: (packageDirectory) => this.commands.dependencyNames(packageDirectory),
    tests: () => this.tests.api,
  };

  private explainMissingFracht(): void {
    const message = this.status === undefined ? undefined : statusMessage(this.status);
    this.notifier.show(
      message ?? {
        severity: 'warning',
        text: 'fracht is still being looked for. Try again in a moment.',
        actions: [],
      },
    );
  }

  dispose(): void {
    this.disposed = true;
    for (const disposable of this.disposables.reverse()) {
      disposable.dispose();
    }
  }

  private restart(): Promise<void> {
    this.log.info('Restart of the language server requested.');
    this.notifier.forget();
    this.held.clear();
    return this.enqueueRefresh();
  }

  private enqueueRefresh(): Promise<void> {
    this.queue = this.queue
      .then(() => this.refresh())
      .catch((error: unknown) => {
        this.log.error(
          `Checking fracht failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
        );
      });
    return this.queue;
  }

  // Problems with fracht are told on their own only in a workspace that has a package; elsewhere
  // the extension may be active for one file or a debug session, and the language status shows
  // the state. They are told once a package appears.
  private report(kind: 'status' | 'server', message: UserMessage): void {
    if (this.packages.targets.length > 0) {
      this.notifier.showOnce(message);
    } else {
      this.log.info(`Not shown, as this workspace has no fracht package: ${message.text}`);
      this.held.set(kind, message);
    }
  }

  private releaseHeld(): void {
    if (this.packages.targets.length === 0) {
      return;
    }
    const messages = [...this.held.values()];
    this.held.clear();
    for (const message of messages) {
      this.notifier.showOnce(message);
    }
  }

  private async refresh(): Promise<void> {
    const status = await this.findFracht();
    await this.packages.settled;
    if (this.disposed) {
      return;
    }
    this.status = status;
    this.checks++;
    const message = statusMessage(status);
    if (message === undefined) {
      this.notifier.forget();
      this.held.delete('status');
    } else {
      this.report('status', message);
    }
    this.updateStatusItem();
    // Which directories are members comes from fracht, which is known only now.
    await this.packages.scan();
    this.compileCommands.refreshMissing();
    this.tests.frachtChanged();
    if (status.kind === 'ready') {
      await this.server.start({
        command: { program: status.program, args: ['lsp'] },
        workingDirectory: this.workingDirectory,
        files: this.files,
      });
    } else {
      await this.server.stop();
    }
  }

  private async findFracht(): Promise<FrachtStatus> {
    const choice = parsePathSetting(vscode.workspace.getConfiguration('fracht').get<unknown>('path'), os.homedir());
    if (choice.kind === 'setting-invalid') {
      return choice;
    }
    let program: string;
    if (choice.kind === 'setting') {
      program = choice.program;
    } else {
      const found = findOnPath('fracht', process.env.PATH, isExecutableFile);
      if (found === undefined) {
        this.log.info(`No program named fracht in PATH (${process.env.PATH ?? 'PATH is not set'}).`);
        return { kind: 'not-found', source: 'path' };
      }
      program = found;
    }
    const command = versionCommand(program);
    this.log.info(`Running ${describeCommand(command)}`);
    const result = await runCommand(command, VERSION_TIMEOUT_MILLISECONDS);
    if (result.kind === 'exited') {
      this.log.info(`stdout: ${result.stdout.trim()}`);
      if (result.stderr.trim() !== '') {
        this.log.info(`stderr: ${result.stderr.trim()}`);
      }
    } else {
      this.log.info(`It could not be started: ${result.message}`);
    }
    return classifyVersionProbe(program, choice.kind === 'setting' ? 'setting' : 'path', result);
  }

  private updateStatusItem(): void {
    // The server reports its last state change after its stop, which dispose does not wait for.
    if (this.disposed) {
      return;
    }
    const summary = summarize(this.status, this.server.currentState);
    this.statusItem.text = summary.text;
    this.statusItem.detail = summary.detail;
    this.statusItem.busy = this.status === undefined || this.server.currentState === 'starting';
    this.statusItem.severity = summary.problem
      ? vscode.LanguageStatusSeverity.Error
      : vscode.LanguageStatusSeverity.Information;
    this.statusItem.command = summary.problem
      ? { title: 'Open Setting', command: 'workbench.action.openSettings', arguments: ['fracht.path'] }
      : { title: 'Restart', command: RESTART_COMMAND };
  }
}
