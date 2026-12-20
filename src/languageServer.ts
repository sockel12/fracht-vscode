import * as vscode from 'vscode';
import {
  CloseAction,
  ErrorAction,
  LanguageClient,
  State,
  type DocumentSelector,
  type LanguageClientOptions,
  type ServerOptions,
} from 'vscode-languageclient/node';
import { describeCommand, type Command } from './core/command';
import { RestartBudget } from './core/restartBudget';
import type { FilePattern } from './core/servedFiles';
import type { ServerState } from './core/statusSummary';

export interface ServerLaunch {
  readonly command: Command;
  readonly workingDirectory: string | undefined;
  readonly files: readonly FilePattern[];
}

export interface ServerEvents {
  stateChanged(state: ServerState): void;
  gaveUp(crashes: number, windowMinutes: number): void;
  startFailed(command: Command, reason: string): void;
}

const MAX_CRASHES = 5;
const CRASH_WINDOW_MINUTES = 3;

// The library shows its own notifications for failures, in its own words and sometimes once
// per restart. This extension reports those failures itself, so they only go to the log here.
class QuietLanguageClient extends LanguageClient {
  override error(message: string, data?: unknown): void {
    super.error(message, data, false);
  }
}

export function editorDocumentSelector(files: readonly FilePattern[]): vscode.DocumentFilter[] {
  return files.map((file) => ({
    scheme: 'file',
    pattern:
      file.base === undefined ? file.pattern : new vscode.RelativePattern(vscode.Uri.file(file.base), file.pattern),
  }));
}

function protocolDocumentSelector(files: readonly FilePattern[]): DocumentSelector {
  return files.map((file) => ({
    scheme: 'file',
    pattern:
      file.base === undefined
        ? file.pattern
        : { baseUri: vscode.Uri.file(file.base).toString(), pattern: file.pattern },
  }));
}

export class LanguageServer implements vscode.Disposable {
  private client: QuietLanguageClient | undefined;
  private readonly budget = new RestartBudget(MAX_CRASHES, CRASH_WINDOW_MINUTES * 60_000);
  private state: ServerState = 'stopped';
  private startInProgress = false;

  constructor(
    private readonly log: vscode.LogOutputChannel,
    private readonly events: ServerEvents,
  ) {}

  get currentState(): ServerState {
    return this.state;
  }

  async start(launch: ServerLaunch): Promise<void> {
    await this.stop();
    this.budget.reset();
    const client = this.createClient(launch);
    this.client = client;
    this.log.info(`Starting the language server: ${describeCommand(launch.command)}`);
    this.setState('starting');
    this.startInProgress = true;
    try {
      await client.start();
    } catch (error) {
      if (this.client !== client) {
        return;
      }
      const reason = error instanceof Error ? error.message : String(error);
      this.log.error(`The language server could not be started: ${reason}`);
      this.setState('start-failed');
      this.events.startFailed(launch.command, reason);
    } finally {
      this.startInProgress = false;
    }
  }

  async stop(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    if (client === undefined) {
      return;
    }
    try {
      if (client.needsStop()) {
        await client.stop(2000);
      }
    } catch (error) {
      this.log.warn(`Stopping the language server failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    await client.dispose().catch(() => undefined);
    this.setState('stopped');
  }

  dispose(): void {
    void this.stop();
  }

  private createClient(launch: ServerLaunch): QuietLanguageClient {
    // No transport: with one, the client appends --stdio, which fracht lsp rejects.
    const serverOptions: ServerOptions = {
      command: launch.command.program,
      args: [...launch.command.args],
      options: launch.workingDirectory === undefined ? {} : { cwd: launch.workingDirectory },
    };
    const clientOptions: LanguageClientOptions = {
      documentSelector: protocolDocumentSelector(launch.files),
      outputChannel: this.log,
      initializationFailedHandler: () => false,
      errorHandler: {
        error: (_error, _message, count) => ({
          action: (count ?? 0) <= 3 ? ErrorAction.Continue : ErrorAction.Shutdown,
          handled: true,
        }),
        closed: () => this.serverClosed(),
      },
    };
    const client = new QuietLanguageClient('fracht', 'fracht', serverOptions, clientOptions);
    client.onDidChangeState((event) => {
      if (this.client !== client) {
        return;
      }
      if (event.newState === State.Running) {
        this.setState('running');
      } else if (event.newState === State.Starting) {
        this.setState('starting');
      } else if (event.newState === State.StartFailed && !this.startInProgress) {
        this.setState('start-failed');
        this.events.startFailed(launch.command, 'it ended while it was started again');
      }
    });
    return client;
  }

  private serverClosed(): { action: CloseAction; handled: true } {
    if (this.budget.recordCrash(Date.now()) === 'restart') {
      this.log.warn('The language server stopped unexpectedly; starting it again.');
      return { action: CloseAction.Restart, handled: true };
    }
    this.log.error(
      `The language server stopped ${String(MAX_CRASHES)} times within ${String(CRASH_WINDOW_MINUTES)} minutes; it is not started again.`,
    );
    this.setState('gave-up');
    this.events.gaveUp(MAX_CRASHES, CRASH_WINDOW_MINUTES);
    return { action: CloseAction.DoNotRestart, handled: true };
  }

  private setState(state: ServerState): void {
    if (this.state !== state) {
      this.state = state;
      this.events.stateChanged(state);
    }
  }
}
