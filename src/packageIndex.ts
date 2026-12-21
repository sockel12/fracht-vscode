import { existsSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { isInside, MANIFEST, packageOf, workspacePackages } from './core/packages';

export class PackageIndex implements vscode.Disposable {
  private directories: string[] = [];
  private lastUsed: string | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly manifestChanged = new vscode.EventEmitter<vscode.Uri>();
  private readonly disposables: { dispose(): unknown }[] = [];
  private scanning: Promise<void> = Promise.resolve();

  readonly onDidChange = this.changed.event;
  // VS Code delivers the events of one glob to one watcher of an extension only, so this is the
  // watcher of Fracht.toml for all parts of the extension.
  readonly onDidChangeManifest = this.manifestChanged.event;

  constructor(private readonly log: vscode.LogOutputChannel) {
    const watcher = vscode.workspace.createFileSystemWatcher(`**/${MANIFEST}`);
    // A folder that is moved in or deleted as a whole may be reported alone, without the
    // manifest in it.
    const folders = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
    this.disposables.push(
      this.changed,
      this.manifestChanged,
      watcher,
      folders,
      folders.onDidCreate((uri) => {
        if (existsSync(path.join(uri.fsPath, MANIFEST))) {
          void this.scan();
        }
      }),
      folders.onDidDelete((uri) => {
        if (this.directories.some((directory) => directory === uri.fsPath || isInside(uri.fsPath, directory))) {
          void this.scan();
        }
      }),
      watcher.onDidChange((uri) => {
        this.manifestChanged.fire(uri);
      }),
      // On macOS, a write to an existing file can arrive as a creation.
      watcher.onDidCreate((uri) => {
        void this.scan();
        this.manifestChanged.fire(uri);
      }),
      watcher.onDidDelete(() => void this.scan()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.scan()),
      vscode.window.onDidChangeActiveTextEditor(() => {
        this.changed.fire();
      }),
    );
  }

  // Settles when the scan that was requested last has finished.
  get settled(): Promise<void> {
    return this.scanning;
  }

  get packages(): readonly string[] {
    return this.directories;
  }

  scan(): Promise<void> {
    this.scanning = this.scanning.then(async () => {
      const manifests = await vscode.workspace.findFiles(`**/${MANIFEST}`, '**/{node_modules,.git}/**');
      const roots = (vscode.workspace.workspaceFolders ?? [])
        .filter((folder) => folder.uri.scheme === 'file')
        .map((folder) => folder.uri.fsPath);
      const found = workspacePackages(
        manifests.filter((uri) => uri.scheme === 'file').map((uri) => uri.fsPath),
        roots,
      );
      if (found.join('\n') !== this.directories.join('\n')) {
        this.directories = found;
        this.log.info(`Packages: ${found.length === 0 ? 'none' : found.join(', ')}`);
        await vscode.commands.executeCommand('setContext', 'fracht.hasPackage', found.length > 0);
        this.changed.fire();
      }
    });
    return this.scanning;
  }

  // The package that a command started now acts on, if that is clear without asking.
  get current(): string | undefined {
    if (this.directories.length === 1) {
      return this.directories[0];
    }
    const editor = vscode.window.activeTextEditor;
    const fromEditor =
      editor?.document.uri.scheme === 'file' ? packageOf(editor.document.uri.fsPath, this.directories) : undefined;
    if (fromEditor !== undefined) {
      return fromEditor;
    }
    return this.lastUsed !== undefined && this.directories.includes(this.lastUsed) ? this.lastUsed : undefined;
  }

  async choose(): Promise<string | undefined> {
    const current = this.current;
    if (current !== undefined) {
      this.lastUsed = current;
      return current;
    }
    if (this.directories.length === 0) {
      void vscode.window.showErrorMessage(
        'There is no fracht package in this workspace: no Fracht.toml was found. Open a folder with one, or create one with "fracht: New Package".',
      );
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      this.directories.map((directory) => ({
        label: path.basename(directory),
        description: vscode.workspace.asRelativePath(directory),
        directory,
      })),
      { title: 'fracht: Which package?', placeHolder: 'The package to run the command for' },
    );
    if (picked !== undefined) {
      this.lastUsed = picked.directory;
    }
    return picked?.directory;
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
