import * as path from 'node:path';
import * as vscode from 'vscode';
import type { FrachtApi, Snapshot } from '../../src/frachtExtension';

export const WORKSPACE = path.resolve(__dirname, '../../../test/fixtures/workspace');
export const SCRATCH = process.env.FRACHT_TEST_SCRATCH_DIR ?? '';
export const WITH_REAL_FRACHT = process.env.FRACHT_TEST_REAL === '1';
export const WITH_EVEN_BETTER_TOML = process.env.FRACHT_TEST_EVEN_BETTER_TOML === '1';

export async function frachtApi(): Promise<FrachtApi> {
  const extension = vscode.extensions.getExtension<FrachtApi>('sockel12.fracht');
  if (extension === undefined) {
    throw new Error('the extension sockel12.fracht is not loaded');
  }
  return extension.activate();
}

export async function waitFor<T>(
  description: string,
  probe: () => T | undefined | false,
  timeoutMilliseconds = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMilliseconds;
  for (;;) {
    const value = probe();
    if (value !== undefined && value !== false) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for: ${description}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export async function waitForSnapshot(
  api: FrachtApi,
  description: string,
  condition: (snapshot: Snapshot) => boolean,
  timeoutMilliseconds?: number,
): Promise<Snapshot> {
  return waitFor(
    `${description} (last: ${JSON.stringify(api.snapshot())})`,
    () => {
      const snapshot = api.snapshot();
      return condition(snapshot) ? snapshot : undefined;
    },
    timeoutMilliseconds,
  );
}

export async function setFrachtPath(value: string | undefined): Promise<void> {
  await vscode.workspace.getConfiguration('fracht').update('path', value, vscode.ConfigurationTarget.Global);
}

export async function openFixture(relativePath: string): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument(path.join(WORKSPACE, relativePath));
  await vscode.window.showTextDocument(document);
  return document;
}

export function diagnosticsOf(document: vscode.TextDocument): readonly vscode.Diagnostic[] {
  return vscode.languages.getDiagnostics(document.uri);
}
