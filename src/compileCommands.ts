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

export interface CompileCommandsState {
  readonly runs: number;
  readonly failures: ReadonlyMap<string, string>;
}

export class CompileCommands implements vscode.Disposable {
  private readonly scheduler: RefreshScheduler<NodeJS.Timeout>;
  private readonly failures = new Map<string, string>();
  private readonly requested = new Set<string>();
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
    return this.failures.get(this.packages.compileCommandsUnit(directory));
  }

  // Once for each package or workspace that has no compile_commands.json yet.
  refreshMissing(): void {
    for (const directory of new Set(this.packages.targets.map((target) => this.packages.compileCommandsUnit(target)))) {
      if (!existsSync(this.packages.compileCommandsFile(directory))) {
        if (!this.requested.has(directory)) {
          this.request(directory);
        }
      } else {
        this.offer(directory);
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
    const directory = affectsCompileCommands(uri.fsPath, this.packages.targets);
    if (directory !== undefined) {
      this.request(directory);
    }
  }

  // One file for a workspace: the requests of its members and of its top are one.
  private request(directory: string): void {
    const unit = this.packages.compileCommandsUnit(directory);
    if (this.enabledFor(unit)) {
      this.requested.add(unit);
      this.scheduler.request(unit);
    }
  }

  private async refresh(directory: string): Promise<void> {
    try {
      await this.refreshNow(directory);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.error(`The refresh of compile_commands.json in ${directory} failed: ${message}`);
      this.failures.set(directory, message);
      this.changed.fire();
    } finally {
      this.requested.delete(directory);
    }
  }

  private async refreshNow(directory: string): Promise<void> {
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
      this.offer(directory);
    } else {
      const firstError = output.split('\n').find((line) => line.startsWith('error:')) ?? output.split('\n')[0] ?? '';
      this.failures.set(directory, firstError.replace(/^error:\s*/, ''));
      this.log.warn(`compile_commands.json of ${directory} was not refreshed.`);
    }
    this.changed.fire();
  }

  private offer(directory: string): void {
    this.offerCpptools(directory).catch((error: unknown) => {
      this.log.warn(
        `Offering to set C_Cpp.default.compileCommands failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  private async offerCpptools(directory: string): Promise<void> {
    if (this.cpptoolsAsked || vscode.extensions.getExtension(CPPTOOLS) === undefined) {
      return;
    }
    if (this.workspaceState.get<unknown>(CPPTOOLS_NEVER_KEY) === true) {
      return;
    }
    const file = this.packages.compileCommandsFile(directory);
    const inside = [
      directory,
      ...this.packages.targets.filter((target) => this.packages.compileCommandsUnit(target) === directory),
    ];
    const folder = inside
      .map((candidate) => vscode.workspace.getWorkspaceFolder(vscode.Uri.file(candidate)))
      .find((candidate) => candidate !== undefined);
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
