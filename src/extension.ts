import type * as vscode from 'vscode';
import { FrachtExtension, type FrachtApi } from './frachtExtension';

export function activate(context: vscode.ExtensionContext): FrachtApi {
  const extension = new FrachtExtension(context.workspaceState);
  context.subscriptions.push(extension);
  return extension.api;
}
