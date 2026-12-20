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
import { serverGaveUpMessage, serverStartFailedMessage, statusMessage } from './core/messages';
import { frachtHome, servedFilePatterns, type FilePattern } from './core/servedFiles';
import { summarize, type ServerState } from './core/statusSummary';
import { editorDocumentSelector, LanguageServer } from './languageServer';
import { Notifier, RESTART_COMMAND } from './notifier';
import { isExecutableFile, runCommand } from './process';

const VERSION_TIMEOUT_MILLISECONDS = 10_000;

export interface Snapshot {
  readonly fracht: FrachtStatus | undefined;
  readonly server: ServerState;
  readonly messages: readonly string[];
  readonly checks: number;
}

// What `activate` returns. The integration tests read it; nothing else should rely on it.
export interface FrachtApi {
  snapshot(): Snapshot;
}

export class FrachtExtension implements vscode.Disposable {
  private readonly log: vscode.LogOutputChannel;
  private readonly notifier: Notifier;
  private readonly server: LanguageServer;
  private readonly statusItem: vscode.LanguageStatusItem;
  private readonly files: readonly FilePattern[];
  private readonly workingDirectory: string | undefined;
  private readonly disposables: { dispose(): unknown }[] = [];
  private status: FrachtStatus | undefined;
  private checks = 0;
  private disposed = false;
  private queue: Promise<void> = Promise.resolve();

  constructor() {
    this.log = vscode.window.createOutputChannel('fracht', { log: true });
    this.notifier = new Notifier(this.log);
    this.server = new LanguageServer(this.log, {
      stateChanged: () => {
        this.updateStatusItem();
      },
      gaveUp: (crashes, windowMinutes) => {
        this.notifier.showOnce(serverGaveUpMessage(crashes, windowMinutes));
      },
      startFailed: (command: Command, reason) => {
        this.notifier.showOnce(serverStartFailedMessage(command.program, reason));
      },
    });
    this.workingDirectory = vscode.workspace.workspaceFolders?.find((folder) => folder.uri.scheme === 'file')?.uri
      .fsPath;
    this.files = servedFilePatterns(frachtHome(process.env, this.workingDirectory ?? os.homedir()));
    this.statusItem = vscode.languages.createLanguageStatusItem('fracht.status', editorDocumentSelector(this.files));
    this.statusItem.name = 'fracht';
    this.updateStatusItem();

    this.disposables.push(
      this.log,
      this.statusItem,
      this.server,
      vscode.commands.registerCommand(RESTART_COMMAND, () => this.restart()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('fracht.path')) {
          this.log.info('The setting fracht.path changed.');
          void this.enqueueRefresh();
        }
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        this.log.info('The workspace is trusted now; its value of fracht.path counts.');
        void this.enqueueRefresh();
      }),
    );
    void this.enqueueRefresh();
  }

  readonly api: FrachtApi = {
    snapshot: () => ({
      fracht: this.status,
      server: this.server.currentState,
      messages: [...this.notifier.shownMessages],
      checks: this.checks,
    }),
  };

  dispose(): void {
    this.disposed = true;
    for (const disposable of this.disposables.reverse()) {
      disposable.dispose();
    }
  }

  private restart(): Promise<void> {
    this.log.info('Restart of the language server requested.');
    this.notifier.forget();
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

  private async refresh(): Promise<void> {
    const status = await this.findFracht();
    if (this.disposed) {
      return;
    }
    this.status = status;
    this.checks++;
    const message = statusMessage(status);
    if (message === undefined) {
      this.notifier.forget();
    } else {
      this.notifier.showOnce(message);
    }
    this.updateStatusItem();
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
