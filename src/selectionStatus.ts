import * as path from 'node:path';
import * as vscode from 'vscode';
import { describeSelection } from './core/selection';
import type { CompileCommands } from './compileCommands';
import type { PackageIndex } from './packageIndex';
import type { SelectionStore } from './selectionStore';

export const SELECTION_MENU_COMMAND = 'fracht.selectProfileOrTarget';

// One entry for profile and target together: both describe the same build, and two entries for
// one package would crowd the status bar.
export class SelectionStatus implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem('fracht.selection', vscode.StatusBarAlignment.Left, 40);
  private readonly disposables: { dispose(): unknown }[] = [];

  constructor(
    private readonly packages: PackageIndex,
    private readonly selections: SelectionStore,
    private readonly compileCommands: CompileCommands,
  ) {
    this.item.name = 'fracht Profile and Target';
    this.item.command = SELECTION_MENU_COMMAND;
    this.disposables.push(
      this.item,
      packages.onDidChange(() => {
        this.update();
      }),
      selections.onDidChange(() => {
        this.update();
      }),
      compileCommands.onDidChange(() => {
        this.update();
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        this.update();
      }),
    );
    this.update();
  }

  get text(): string | undefined {
    return this.item.text;
  }

  update(): void {
    const directory = this.packages.current ?? this.packages.targets[0];
    if (!vscode.workspace.isTrusted || directory === undefined) {
      this.item.hide();
      return;
    }
    const selection = describeSelection(this.selections.get(directory));
    const shown = this.packages.selectionDirectory(directory);
    const name = this.packages.targets.length > 1 ? `${path.basename(shown)}: ` : '';
    const failure = this.compileCommands.failureOf(directory);
    this.item.text = `${failure === undefined ? '$(tools)' : '$(warning)'} ${name}${selection}`;
    const tooltip = new vscode.MarkdownString(
      `fracht builds ${this.packages.isWorkspaceTop(shown) ? 'the workspace' : 'the package'}${name === '' ? '' : ` \`${path.basename(shown)}\``} with the profile and target shown. Click to change them.`,
    );
    if (failure !== undefined) {
      tooltip.appendMarkdown('\n\n');
      tooltip.appendText(
        `compile_commands.json could not be refreshed: ${failure}. Details are in the output channel fracht.`,
      );
    }
    this.item.tooltip = tooltip;
    this.item.backgroundColor =
      failure === undefined ? undefined : new vscode.ThemeColor('statusBarItem.warningBackground');
    this.item.show();
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }
}
