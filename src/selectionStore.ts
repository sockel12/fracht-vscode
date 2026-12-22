import * as vscode from 'vscode';
import { readSelection, readTargets, rememberTarget, type Selection } from './core/selection';

const TARGETS_KEY = 'fracht.targets';

export class SelectionStore implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<string>();
  readonly onDidChange = this.changed.event;

  // `keyOf` maps a package to the directory whose selection it uses: in a workspace, profile and target
  // are those of the one build/.
  constructor(
    private readonly state: vscode.Memento,
    private readonly keyOf: (packageDirectory: string) => string = (directory) => directory,
  ) {}

  get(packageDirectory: string): Selection {
    return readSelection(this.state.get<unknown>(this.key(packageDirectory)));
  }

  async set(packageDirectory: string, selection: Selection): Promise<void> {
    await this.state.update(this.key(packageDirectory), selection);
    if (selection.target !== undefined) {
      await this.state.update(TARGETS_KEY, rememberTarget(this.targets(), selection.target));
    }
    this.changed.fire(packageDirectory);
  }

  targets(): string[] {
    return readTargets(this.state.get<unknown>(TARGETS_KEY));
  }

  dispose(): void {
    this.changed.dispose();
  }

  private key(packageDirectory: string): string {
    return `fracht.selection:${this.keyOf(packageDirectory)}`;
  }
}
