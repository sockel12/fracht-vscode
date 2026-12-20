import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  addArgs,
  checkPackageName,
  newArgs,
  TASK_COMMANDS,
  type FrachtCommand,
  type TaskCommand,
} from './core/frachtCommands';
import { dependencyNames, readSymbols } from './core/dependencySymbols';
import { MANIFEST } from './core/packages';
import { checkTarget, type Profile } from './core/selection';
import type { PackageIndex } from './packageIndex';
import { SELECTION_MENU_COMMAND } from './selectionStatus';
import type { SelectionStore } from './selectionStore';
import type { FrachtTasks, TaskRequest } from './tasks';

export const TASK_COMMAND_IDS: Record<TaskCommand, string> = {
  build: 'fracht.build',
  test: 'fracht.test',
  clean: 'fracht.clean',
  fmt: 'fracht.format',
  'fmt-check': 'fracht.checkFormatting',
  tidy: 'fracht.lint',
  compdb: 'fracht.writeCompileCommands',
  doctor: 'fracht.doctor',
  fetch: 'fracht.fetch',
  update: 'fracht.update',
  tree: 'fracht.dependencyTree',
  vendor: 'fracht.vendor',
  package: 'fracht.package',
};

const UNTRUSTED =
  'fracht runs no commands in a workspace you do not trust: they compile and run its code and may download what its manifest names. Trust the workspace to use them.';

export class FrachtCommands implements vscode.Disposable {
  private readonly disposables: { dispose(): unknown }[] = [];

  constructor(
    private readonly program: () => string | undefined,
    private readonly explainMissingFracht: () => void,
    private readonly packages: PackageIndex,
    private readonly selections: SelectionStore,
    private readonly tasks: FrachtTasks,
  ) {
    for (const command of TASK_COMMANDS) {
      this.disposables.push(
        vscode.commands.registerCommand(TASK_COMMAND_IDS[command], () => this.runInPackage(command, [])),
      );
    }
    this.disposables.push(
      vscode.commands.registerCommand('fracht.addDependency', (name?: unknown, requirement?: unknown, dev?: unknown) =>
        this.addDependency(name, requirement, dev),
      ),
      vscode.commands.registerCommand('fracht.removeDependency', (name?: unknown) => this.removeDependency(name)),
      vscode.commands.registerCommand('fracht.newPackage', (parent?: unknown, name?: unknown, library?: unknown) =>
        this.newPackage(parent, name, library),
      ),
      vscode.commands.registerCommand('fracht.init', () => this.init()),
      vscode.commands.registerCommand('fracht.selectProfile', (profile?: unknown) => this.selectProfile(profile)),
      vscode.commands.registerCommand('fracht.selectTarget', (target?: unknown) => this.selectTarget(target)),
      vscode.commands.registerCommand(SELECTION_MENU_COMMAND, () => this.selectionMenu()),
    );
  }

  dependencyNames = async (directory: string): Promise<string[]> => {
    const uri = vscode.Uri.file(path.join(directory, MANIFEST));
    await vscode.workspace.openTextDocument(uri);
    const symbols: unknown = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', uri);
    return dependencyNames(readSymbols(symbols));
  };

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

  private async runInPackage(command: FrachtCommand, extraArgs: readonly string[]): Promise<number | undefined> {
    const program = this.ready();
    if (program === undefined) {
      return undefined;
    }
    const directory = await this.packages.choose();
    if (directory === undefined) {
      return undefined;
    }
    return this.run(program, { command, workingDirectory: directory, packageDirectory: directory, extraArgs });
  }

  private async run(program: string, request: TaskRequest): Promise<number | undefined> {
    const task = this.tasks.create(program, request, this.packages.packages.length > 1);
    // A short process can end before executeTask resolves, so the listener starts first.
    const ended: vscode.TaskProcessEndEvent[] = [];
    let report: ((event: vscode.TaskProcessEndEvent) => void) | undefined;
    const listener = vscode.tasks.onDidEndTaskProcess((event) => {
      ended.push(event);
      report?.(event);
    });
    try {
      const execution = await vscode.tasks.executeTask(task);
      return await new Promise((resolve) => {
        report = (event): void => {
          if (event.execution === execution) {
            resolve(event.exitCode);
          }
        };
        ended.forEach(report);
      });
    } finally {
      listener.dispose();
    }
  }

  private async addDependency(name: unknown, requirement: unknown, dev: unknown): Promise<number | undefined> {
    if (this.ready() === undefined) {
      return undefined;
    }
    const packageName =
      typeof name === 'string'
        ? name
        : await vscode.window.showInputBox({
            title: 'fracht: Add Dependency (1/3)',
            prompt: 'The name of the package to add',
            placeHolder: 'fmt',
            validateInput: (text) => checkPackageName(text),
          });
    if (packageName === undefined || checkPackageName(packageName) !== undefined) {
      return undefined;
    }
    const versionRequirement =
      typeof requirement === 'string'
        ? requirement
        : await vscode.window.showInputBox({
            title: 'fracht: Add Dependency (2/3)',
            prompt: 'A version requirement, or nothing for the newest version',
            placeHolder: 'such as 10.2 or >=1.4, <2',
          });
    if (versionRequirement === undefined) {
      return undefined;
    }
    let forTests = typeof dev === 'boolean' ? dev : undefined;
    if (forTests === undefined) {
      const table = await vscode.window.showQuickPick(
        [
          { label: '[dependencies]', description: 'used by the package', dev: false },
          { label: '[dev-dependencies]', description: 'used only by the tests', dev: true },
        ],
        { title: 'fracht: Add Dependency (3/3)' },
      );
      forTests = table?.dev;
    }
    if (forTests === undefined) {
      return undefined;
    }
    return this.runInPackage('add', addArgs(packageName, versionRequirement, forTests));
  }

  private async removeDependency(name: unknown): Promise<number | undefined> {
    if (this.ready() === undefined) {
      return undefined;
    }
    const directory = await this.packages.choose();
    if (directory === undefined) {
      return undefined;
    }
    let dependency = typeof name === 'string' ? name : undefined;
    if (dependency === undefined) {
      const names = await this.dependencyNames(directory);
      dependency =
        names.length > 0
          ? await vscode.window.showQuickPick(names, { title: 'fracht: Remove Dependency' })
          : await vscode.window.showInputBox({
              title: 'fracht: Remove Dependency',
              prompt:
                'The language server listed no dependencies of this package. Type the name of the dependency to remove.',
              validateInput: (text) => checkPackageName(text),
            });
    }
    const program = this.program();
    if (dependency === undefined || program === undefined) {
      return undefined;
    }
    return this.run(program, {
      command: 'remove',
      workingDirectory: directory,
      packageDirectory: directory,
      extraArgs: [dependency.trim()],
    });
  }

  // The arguments, from a keybinding or a test, skip the questions they answer.
  private async newPackage(parentArgument: unknown, nameArgument: unknown, libraryArgument: unknown): Promise<void> {
    const program = this.ready();
    if (program === undefined) {
      return;
    }
    const parent =
      typeof parentArgument === 'string'
        ? [vscode.Uri.file(parentArgument)]
        : await vscode.window.showOpenDialog({
            title: 'fracht: New Package — the folder to create it in',
            canSelectFolders: true,
            canSelectFiles: false,
            canSelectMany: false,
            openLabel: 'Create the Package Here',
            ...(vscode.workspace.workspaceFolders?.[0] === undefined
              ? {}
              : { defaultUri: vscode.workspace.workspaceFolders[0].uri }),
          });
    const parentDirectory = parent?.[0]?.fsPath;
    if (parentDirectory === undefined) {
      return;
    }
    const name =
      typeof nameArgument === 'string'
        ? nameArgument
        : await vscode.window.showInputBox({
            title: 'fracht: New Package',
            prompt: `The name of the package; fracht creates ${parentDirectory}${path.sep}<name>`,
            validateInput: (text) => checkPackageName(text),
          });
    if (name === undefined || checkPackageName(name) !== undefined) {
      return;
    }
    const kind =
      typeof libraryArgument === 'boolean'
        ? { library: libraryArgument }
        : await vscode.window.showQuickPick(
            [
              { label: 'Program', description: 'with src/main.cpp', library: false },
              { label: 'Library', description: 'no src/main.cpp', library: true },
            ],
            { title: 'fracht: New Package' },
          );
    if (kind === undefined) {
      return;
    }
    const exitCode = await this.run(program, {
      command: 'new',
      workingDirectory: parentDirectory,
      extraArgs: newArgs(name, kind.library),
    });
    if (exitCode !== 0) {
      return;
    }
    const created = vscode.Uri.file(path.join(parentDirectory, name.trim()));
    const choice = await vscode.window.showInformationMessage(
      `fracht created the package ${name.trim()} in ${created.fsPath}.`,
      'Open',
      'Open in New Window',
      'Add to Workspace',
    );
    if (choice === 'Open' || choice === 'Open in New Window') {
      await vscode.commands.executeCommand('vscode.openFolder', created, {
        forceNewWindow: choice === 'Open in New Window',
      });
    } else if (choice === 'Add to Workspace') {
      vscode.workspace.updateWorkspaceFolders(vscode.workspace.workspaceFolders?.length ?? 0, 0, { uri: created });
    }
  }

  private async init(): Promise<number | undefined> {
    const program = this.ready();
    if (program === undefined) {
      return undefined;
    }
    const folders = (vscode.workspace.workspaceFolders ?? []).filter((folder) => folder.uri.scheme === 'file');
    const folder =
      folders.length <= 1
        ? folders[0]
        : await vscode.window.showWorkspaceFolderPick({ placeHolder: 'The folder to turn into a fracht package' });
    if (folder === undefined) {
      return undefined;
    }
    return this.run(program, { command: 'init', workingDirectory: folder.uri.fsPath });
  }

  private async selectProfile(profile: unknown): Promise<void> {
    const directory = await this.packages.choose();
    if (directory === undefined) {
      return;
    }
    const current = this.selections.get(directory);
    let chosen: Profile | undefined = profile === 'dev' || profile === 'release' ? profile : undefined;
    if (chosen === undefined) {
      const picked = await vscode.window.showQuickPick(
        [
          { label: 'dev', description: 'unoptimized, with debug information', profile: 'dev' as const },
          { label: 'release', description: 'optimized (--release)', profile: 'release' as const },
        ].map((item) => ({ ...item, picked: item.profile === current.profile })),
        { title: `fracht: Profile of ${path.basename(directory)}`, placeHolder: `Now: ${current.profile}` },
      );
      chosen = picked?.profile;
    }
    if (chosen !== undefined) {
      await this.selections.set(directory, { ...current, profile: chosen });
    }
  }

  // `target` from a keybinding or a test: a triple, or null for none.
  private async selectTarget(target: unknown): Promise<void> {
    const directory = await this.packages.choose();
    if (directory === undefined) {
      return;
    }
    const current = this.selections.get(directory);
    let chosen: string | null | undefined =
      target === null
        ? null
        : typeof target === 'string' && checkTarget(target) === undefined
          ? target.trim()
          : undefined;
    if (chosen === undefined) {
      chosen = await this.pickTarget(directory, current.target);
    }
    if (chosen === undefined) {
      return;
    }
    await this.selections.set(
      directory,
      chosen === null ? { profile: current.profile } : { ...current, target: chosen },
    );
  }

  private pickTarget(directory: string, current: string | undefined): Promise<string | null | undefined> {
    return new Promise((resolve) => {
      const pick = vscode.window.createQuickPick<vscode.QuickPickItem & { target: string | null }>();
      const fixed = [
        { label: 'None', description: 'the native compiler', target: null },
        ...this.selections.targets().map((known) => ({ label: known, description: 'used before', target: known })),
      ];
      pick.title = `fracht: Target of ${path.basename(directory)}`;
      pick.placeholder = `Now: ${current ?? 'none'}. Type a target triple, such as aarch64-linux-gnu`;
      pick.items = fixed;
      pick.onDidChangeValue((value) => {
        const typed = value.trim();
        pick.items =
          typed === '' || checkTarget(typed) !== undefined || fixed.some((item) => item.label === typed)
            ? fixed
            : [{ label: typed, description: 'the target you typed', target: typed }, ...fixed];
      });
      let settled = false;
      pick.onDidAccept(() => {
        settled = true;
        resolve(pick.selectedItems[0]?.target);
        pick.hide();
      });
      pick.onDidHide(() => {
        if (!settled) {
          resolve(undefined);
        }
        pick.dispose();
      });
      pick.show();
    });
  }

  private async selectionMenu(): Promise<void> {
    const choice = await vscode.window.showQuickPick(
      [
        { label: 'Select Profile', command: 'fracht.selectProfile' },
        { label: 'Select Target', command: 'fracht.selectTarget' },
        { label: 'Write Compile Commands', command: 'fracht.writeCompileCommands' },
      ],
      { title: 'fracht' },
    );
    if (choice !== undefined) {
      await vscode.commands.executeCommand(choice.command);
    }
  }
}
