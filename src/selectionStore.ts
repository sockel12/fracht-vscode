import * as vscode from 'vscode';
import { readSelection, readTargets, rememberTarget, type Selection } from './core/selection';

const TARGETS_KEY = 'fracht.targets';

export class SelectionStore implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<string>();
  readonly onDidChange = this.changed.event;

  constructor(private readonly state: vscode.Memento) {}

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
    return `fracht.selection:${packageDirectory}`;
  }
}
