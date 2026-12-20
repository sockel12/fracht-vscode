import { existsSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { describeCommand } from './core/command';
import { pointsTo, settingValueFor } from './core/compileCommandsSetting';
import { backgroundCompdbArgs } from './core/frachtCommands';
import { affectsCompileCommands, CODE_FILE_GLOB } from './core/packages';
import { RefreshScheduler } from './core/refreshScheduler';
import type { PackageIndex } from './packageIndex';
import { runCommand } from './process';
import type { SelectionStore } from './selectionStore';

const DELAY_MILLISECONDS = 750;
const TIMEOUT_MILLISECONDS = 5 * 60_000;
const SETTING = 'compileCommands.autoRefresh';
const CPPTOOLS = 'ms-vscode.cpptools';
const CPPTOOLS_NEVER_KEY = 'fracht.cpptools.never';

export function compileCommandsFile(packageDirectory: string): string {
  return path.join(packageDirectory, 'build', 'compile_commands.json');
}

export interface CompileCommandsState {
  readonly runs: number;
  readonly failures: ReadonlyMap<string, string>;
}

export class CompileCommands implements vscode.Disposable {
  private readonly scheduler: RefreshScheduler<NodeJS.Timeout>;
  private readonly failures = new Map<string, string>();
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly disposables: { dispose(): unknown }[] = [];
  private runs = 0;
  private cpptoolsAsked = false;

  readonly onDidChange = this.changed.event;

  constructor(
    private readonly log: vscode.LogOutputChannel,
    private readonly program: () => string | undefined,
    private readonly packages: PackageIndex,
    private readonly selections: SelectionStore,
    private readonly workspaceState: vscode.Memento,
  ) {
    this.scheduler = new RefreshScheduler(DELAY_MILLISECONDS, (directory) => this.refresh(directory), {
      set: (callback, milliseconds) => setTimeout(callback, milliseconds),
      clear: (handle) => {
        clearTimeout(handle);
      },
    });
    const code = vscode.workspace.createFileSystemWatcher(CODE_FILE_GLOB, false, true, false);
    this.disposables.push(
      this.changed,
      code,
      code.onDidCreate((uri) => {
        this.fileChanged(uri);
      }),
      code.onDidDelete((uri) => {
        this.fileChanged(uri);
      }),
      packages.onDidChangeManifest((uri) => {
        this.fileChanged(uri);
      }),
      packages.onDidChange(() => {
        this.refreshMissing();
      }),
      selections.onDidChange((directory) => {
        this.request(directory);
      }),
    );
  }

  get state(): CompileCommandsState {
    return { runs: this.runs, failures: new Map(this.failures) };
  }

  private enabledFor(directory: string): boolean {
    return (
      vscode.workspace.isTrusted &&
      vscode.workspace.getConfiguration('fracht', vscode.Uri.file(directory)).get<unknown>(SETTING) !== false &&
      this.program() !== undefined
    );
  }

  failureOf(directory: string): string | undefined {
    return this.failures.get(directory);
  }

  // Once for each package that has no compile_commands.json yet.
  refreshMissing(): void {
    for (const directory of this.packages.packages) {
      if (!existsSync(compileCommandsFile(directory))) {
        this.request(directory);
      } else {
        void this.offerCpptools(directory);
      }
    }
  }

  dispose(): void {
    this.scheduler.stop();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private fileChanged(uri: vscode.Uri): void {
    if (uri.scheme !== 'file') {
      return;
    }
    const directory = affectsCompileCommands(uri.fsPath, this.packages.packages);
    if (directory !== undefined) {
      this.request(directory);
    }
  }

  private request(directory: string): void {
    if (this.enabledFor(directory)) {
      this.scheduler.request(directory);
    }
  }

  private async refresh(directory: string): Promise<void> {
    const program = this.program();
    if (program === undefined || !this.enabledFor(directory)) {
      return;
    }
    const lockfileExists = existsSync(path.join(directory, 'Fracht.lock'));
    const command = { program, args: backgroundCompdbArgs(this.selections.get(directory), lockfileExists) };
    this.runs++;
    this.log.info(`Refreshing compile_commands.json in ${directory}: ${describeCommand(command)}`);
    const result = await runCommand(command, TIMEOUT_MILLISECONDS, directory);
    const output = result.kind === 'exited' ? `${result.stdout}${result.stderr}`.trim() : result.message;
    if (output !== '') {
      this.log.info(output);
    }
    if (result.kind === 'exited' && result.exitCode === 0) {
      this.failures.delete(directory);
      void this.offerCpptools(directory);
    } else {
      const firstError = output.split('\n').find((line) => line.startsWith('error:')) ?? output.split('\n')[0] ?? '';
      this.failures.set(directory, firstError.replace(/^error:\s*/, ''));
      this.log.warn(`compile_commands.json of ${directory} was not refreshed.`);
    }
    this.changed.fire();
  }

  private async offerCpptools(directory: string): Promise<void> {
    if (this.cpptoolsAsked || vscode.extensions.getExtension(CPPTOOLS) === undefined) {
      return;
    }
    if (this.workspaceState.get<unknown>(CPPTOOLS_NEVER_KEY) === true) {
      return;
    }
    const file = compileCommandsFile(directory);
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(directory));
    if (folder === undefined || !existsSync(file)) {
      return;
    }
    const configuration = vscode.workspace.getConfiguration('C_Cpp.default', folder.uri);
    if (pointsTo(configuration.get<unknown>('compileCommands'), file, folder.uri.fsPath)) {
      return;
    }
    this.cpptoolsAsked = true;
    const value = settingValueFor(file, folder.uri.fsPath);
    const choice = await vscode.window.showInformationMessage(
      `The C/C++ extension does not use fracht's compile commands. Set C_Cpp.default.compileCommands to ${value} in the settings of this workspace folder?`,
      'Set It',
      'Not Now',
      'Never',
    );
    if (choice === 'Set It') {
      await configuration.update('compileCommands', value, vscode.ConfigurationTarget.WorkspaceFolder);
    } else if (choice === 'Never') {
      await this.workspaceState.update(CPPTOOLS_NEVER_KEY, true);
    }
  }
}
