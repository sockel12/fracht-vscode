import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { workspaceNeedsNewerFrachtMessage } from './core/messages';
import { isInside, MANIFEST, packageOf, workspacePackages } from './core/packages';
import { Debouncer } from './core/debouncer';
import { SerialQueue } from './core/serialQueue';
import { readMetadataDocument } from './core/programs';
import {
  compileCommandsFile,
  declaresWorkspace,
  describeWorkspaces,
  packageLists,
  selectionDirectory,
  topAbove,
  workspaceNeedsNewerFracht,
  workspaceOf,
  type Workspace,
} from './core/workspaces';
import type { Notifier } from './notifier';
import { runCommand } from './process';
import type { Version } from './core/version';

const METADATA_TIMEOUT_MILLISECONDS = 60_000;
// A save or a checkout reports a burst of changes; one look at the packages follows when it is over.
const SCAN_DEBOUNCE_MILLISECONDS = 250;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readManifest(directory: string): string | undefined {
  try {
    return readFileSync(path.join(directory, MANIFEST), 'utf8');
  } catch {
    return undefined;
  }
}

export class PackageIndex implements vscode.Disposable {
  private directories: string[] = [];
  private targetDirectories: string[] = [];
  private known: Workspace[] = [];
  private lastUsed: string | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly manifestChanged = new vscode.EventEmitter<vscode.Uri>();
  private readonly disposables: { dispose(): unknown }[] = [];
  private readonly queue = new SerialQueue((error) => {
    this.log.error(
      `Looking for packages failed: ${describeError(error)}\nThe packages found before stay; the next change looks again.`,
    );
  });
  private readonly scanSoon = new Debouncer<NodeJS.Timeout>(SCAN_DEBOUNCE_MILLISECONDS, () => this.scan(), {
    set: (callback, milliseconds) => setTimeout(callback, milliseconds),
    clear: (handle) => {
      clearTimeout(handle);
    },
  });
  private scanning: Promise<void> = Promise.resolve();
  private signature = '';

  readonly onDidChange = this.changed.event;
  // VS Code delivers the events of one glob to one watcher of an extension only, so this is the
  // watcher of Fracht.toml for all parts of the extension.
  readonly onDidChangeManifest = this.manifestChanged.event;

  constructor(
    private readonly log: vscode.LogOutputChannel,
    private readonly notifier: Notifier,
    private readonly program: () => string | undefined,
    private readonly version: () => Version | undefined,
  ) {
    const watcher = vscode.workspace.createFileSystemWatcher(`**/${MANIFEST}`);
    // A folder that is moved in or deleted as a whole may be reported alone, without the
    // manifest in it.
    const folders = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
    this.disposables.push(
      this.changed,
      this.manifestChanged,
      this.scanSoon,
      watcher,
      folders,
      folders.onDidCreate((uri) => {
        if (existsSync(path.join(uri.fsPath, MANIFEST))) {
          void this.scanSoon.trigger();
        }
      }),
      folders.onDidDelete((uri) => {
        if (this.directories.some((directory) => directory === uri.fsPath || isInside(uri.fsPath, directory))) {
          void this.scanSoon.trigger();
        }
      }),
      watcher.onDidChange((uri) => {
        if (this.mayChangeMembers(uri.fsPath)) {
          void this.scanSoon.trigger();
        }
        this.manifestChanged.fire(uri);
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => void this.scan()),
      // On macOS, a write to an existing file can arrive as a creation.
      watcher.onDidCreate((uri) => {
        void this.scanSoon.trigger();
        this.manifestChanged.fire(uri);
      }),
      watcher.onDidDelete(() => void this.scanSoon.trigger()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.scan()),
      vscode.window.onDidChangeActiveTextEditor(() => {
        this.changed.fire();
      }),
    );
  }

  // Settles when the scan that was requested last has finished, also one that waits for a burst of
  // changes to end.
  get settled(): Promise<void> {
    const waiting = this.scanSoon.pending;
    return waiting === undefined ? this.scanning : waiting.then(() => this.scanning);
  }

  // The directories with a package: what has programs and tests.
  get packages(): readonly string[] {
    return this.directories;
  }

  // The directories a command can act on: the packages, and the top of each workspace that is no package.
  get targets(): readonly string[] {
    return this.targetDirectories;
  }

  get workspaces(): readonly Workspace[] {
    return this.known;
  }

  // The directory whose profile and target a directory uses: the top of its workspace.
  selectionDirectory(directory: string): string {
    return selectionDirectory(directory, this.known);
  }

  // The directory that `fracht compdb` runs in for this one: one for the whole workspace.
  compileCommandsUnit(directory: string): string {
    return this.selectionDirectory(directory);
  }

  compileCommandsFile(directory: string): string {
    return compileCommandsFile(directory, this.known);
  }

  isWorkspaceTop(directory: string): boolean {
    return this.known.some((workspace) => workspace.directory === directory);
  }

  private mayChangeMembers(manifest: string): boolean {
    const directory = path.dirname(manifest);
    return this.isWorkspaceTop(directory) || declaresWorkspace(readManifest(directory) ?? '');
  }

  scan(): Promise<void> {
    this.scanning = this.queue.run(async () => {
      const manifests = await vscode.workspace.findFiles(`**/${MANIFEST}`, '**/{node_modules,.git}/**');
      const roots = (vscode.workspace.workspaceFolders ?? [])
        .filter((folder) => folder.uri.scheme === 'file')
        .map((folder) => folder.uri.fsPath);
      const candidates = workspacePackages(
        manifests.filter((uri) => uri.scheme === 'file').map((uri) => uri.fsPath),
        roots,
      );
      const workspaces = await this.readWorkspaces(candidates);
      const lists = packageLists(candidates, workspaces, roots);
      const signature = JSON.stringify([lists, workspaces]);
      if (signature !== this.signature) {
        this.directories = [...lists.packages];
        this.targetDirectories = [...lists.targets];
        this.known = workspaces;
        this.log.info(
          `Packages: ${lists.targets.length === 0 ? 'none' : lists.targets.join(', ')}${workspaces.length === 0 ? '' : `; workspaces: ${describeWorkspaces(workspaces)}`}`,
        );
        await vscode.commands.executeCommand('setContext', 'fracht.hasPackage', lists.targets.length > 0);
        this.signature = signature;
        this.changed.fire();
      }
    });
    return this.scanning;
  }

  // The members come from fracht, which knows the globs and the excludes; without a fracht that
  // knows workspaces, none is found and every manifest is a package, as before fracht 0.6.0.
  private async readWorkspaces(candidates: readonly string[]): Promise<Workspace[]> {
    const program = this.program();
    if (program === undefined || !vscode.workspace.isTrusted) {
      return [];
    }
    const tops = new Set<string>();
    for (const directory of candidates) {
      const own = readManifest(directory);
      const top = own !== undefined && declaresWorkspace(own) ? directory : topAbove(directory, readManifest);
      if (top !== undefined) {
        tops.add(top);
      }
    }
    const found = await Promise.all(
      [...tops].map(async (top) => {
        const outcome = readMetadataDocument(
          top,
          await runCommand({ program, args: ['metadata'] }, METADATA_TIMEOUT_MILLISECONDS, top),
        );
        if (!outcome.ok) {
          this.log.warn(`${outcome.message}\nThe members of the workspace in ${top} are not known.`);
          const version = this.version();
          if (version !== undefined && workspaceNeedsNewerFracht(version, readManifest(top))) {
            this.notifier.showOnce(workspaceNeedsNewerFrachtMessage(version, program));
          }
          return undefined;
        }
        return workspaceOf(outcome.document);
      }),
    );
    return found.filter((workspace): workspace is Workspace => workspace !== undefined);
  }

  // The package that a command started now acts on, if that is clear without asking.
  get current(): string | undefined {
    return this.currentIn(this.targetDirectories);
  }

  private currentIn(directories: readonly string[]): string | undefined {
    if (directories.length === 1) {
      return directories[0];
    }
    const editor = vscode.window.activeTextEditor;
    const fromEditor =
      editor?.document.uri.scheme === 'file' ? packageOf(editor.document.uri.fsPath, directories) : undefined;
    if (fromEditor !== undefined) {
      return fromEditor;
    }
    return this.lastUsed !== undefined && directories.includes(this.lastUsed) ? this.lastUsed : undefined;
  }

  // `package`: only a directory with a package, for what needs programs or acts on one package;
  // `target`: also the top of a workspace without a package, where a command acts on every member.
  async choose(kind: 'package' | 'target' = 'target'): Promise<string | undefined> {
    const directories = kind === 'package' ? this.directories : this.targetDirectories;
    const current = this.currentIn(directories);
    if (current !== undefined) {
      this.lastUsed = current;
      return current;
    }
    if (directories.length === 0) {
      void vscode.window.showErrorMessage(
        'There is no fracht package in this workspace: no Fracht.toml was found. Open a folder with one, or create one with "fracht: New Package".',
      );
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      directories.map((directory) => ({
        label: path.basename(directory),
        description: `${vscode.workspace.asRelativePath(directory)}${this.isWorkspaceTop(directory) ? ' (workspace)' : ''}`,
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
