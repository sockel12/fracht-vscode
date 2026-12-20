import * as vscode from 'vscode';
import { DEBUGGER_SEARCH } from './core/debugging';
import { INSTALLATION_URL, type MessageAction, type UserMessage } from './core/messages';

const ACTION_TITLES: Record<MessageAction, string> = {
  installation: 'Installation Guide',
  'open-setting': 'Open Setting',
  'show-output': 'Show Output',
  'restart-server': 'Restart Language Server',
  'show-debuggers': 'Show Debuggers',
  'open-debugger-setting': 'Open Setting',
};

export const RESTART_COMMAND = 'fracht.restartLanguageServer';

export class Notifier {
  private readonly shown = new Set<string>();
  private readonly history: string[] = [];

  constructor(private readonly log: vscode.LogOutputChannel) {}

  get shownMessages(): readonly string[] {
    return this.history;
  }

  // A message already shown stays quiet until `forget` is called, so that a problem
  // that persists across checks pops up once and not on every check.
  showOnce(message: UserMessage): void {
    if (message.severity === 'error') {
      this.log.error(message.text);
    } else {
      this.log.warn(message.text);
    }
    if (this.shown.has(message.text)) {
      return;
    }
    this.shown.add(message.text);
    this.history.push(message.text);
    this.present(message).catch((error: unknown) => {
      this.log.error(`The action of a message failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  // For a message the user asked for by starting something: shown every time.
  show(message: UserMessage): void {
    this.history.push(message.text);
    this.present(message).catch((error: unknown) => {
      this.log.error(`The action of a message failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  forget(): void {
    this.shown.clear();
  }

  private async present(message: UserMessage): Promise<void> {
    const show = message.severity === 'error' ? vscode.window.showErrorMessage : vscode.window.showWarningMessage;
    const titles = message.actions.map((action) => ACTION_TITLES[action]);
    const chosen = await show(message.text, ...titles);
    const action = message.actions.find((candidate) => ACTION_TITLES[candidate] === chosen);
    switch (action) {
      case 'installation':
        await vscode.env.openExternal(vscode.Uri.parse(INSTALLATION_URL));
        break;
      case 'open-setting':
        await vscode.commands.executeCommand('workbench.action.openSettings', 'fracht.path');
        break;
      case 'show-output':
        this.log.show(true);
        break;
      case 'restart-server':
        await vscode.commands.executeCommand(RESTART_COMMAND);
        break;
      case 'show-debuggers':
        await vscode.commands.executeCommand('workbench.extensions.search', DEBUGGER_SEARCH);
        break;
      case 'open-debugger-setting':
        await vscode.commands.executeCommand('workbench.action.openSettings', 'fracht.debug.debugger');
        break;
      case undefined:
        break;
    }
  }
}
