import * as path from 'node:path';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as vscode from 'vscode';
import { isExecutableFile } from '../../src/process';
import type { FrachtApi, Snapshot } from '../../src/frachtExtension';

export const WORKSPACE = process.env.FRACHT_TEST_WORKSPACE ?? '';
export const SCRATCH = process.env.FRACHT_TEST_SCRATCH_DIR ?? '';
export const CALLS = process.env.FAKE_FRACHT_CALLS ?? '';
export const TEST_PROGRAM_CALLS = process.env.FAKE_GTEST_CALLS ?? '';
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
  probe: () => T | undefined | false | Promise<T | undefined | false>,
  timeoutMilliseconds = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMilliseconds;
  for (;;) {
    const value = await probe();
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

export interface Call {
  readonly args: readonly string[];
  readonly cwd: string;
}

function isCall(value: unknown): value is Call {
  return (
    typeof value === 'object' &&
    value !== null &&
    'args' in value &&
    Array.isArray(value.args) &&
    'cwd' in value &&
    typeof value.cwd === 'string'
  );
}

export function calls(file = CALLS): Call[] {
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line): unknown => JSON.parse(line))
    .filter(isCall);
}

export async function waitForCall(description: string, predicate: (call: Call) => boolean, after = 0): Promise<Call> {
  return waitFor(description, () => calls().slice(after).find(predicate));
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function root(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (folder === undefined) {
    throw new Error('the tests need a workspace folder');
  }
  return folder.uri.fsPath;
}

export // The variables a debugger is started with: `env`, an object, or `environment`, a list of names and values.
function variablesOf(session: Record<string, unknown>): Record<string, string> {
  const { env, environment } = session;
  if (Array.isArray(environment)) {
    return Object.fromEntries(
      environment.flatMap((entry: unknown) =>
        typeof entry === 'object' && entry !== null && 'name' in entry && 'value' in entry
          ? [[String(entry.name), String(entry.value)]]
          : [],
      ),
    );
  }
  return typeof env === 'object' && env !== null
    ? Object.fromEntries(Object.entries(env).map(([name, value]) => [name, String(value)]))
    : {};
}

export // The extension looks for gdb in the PATH of the extension host, which it shares with the tests.
async function withGdb<T>(present: boolean, body: () => Thenable<T>): Promise<T> {
  const saved = process.env.PATH ?? '';
  const directories = saved.split(path.delimiter).filter((d) => !isExecutableFile(path.join(d, 'gdb')));
  if (present) {
    const fake = path.join(SCRATCH, 'gdb');
    mkdirSync(fake, { recursive: true });
    writeFileSync(path.join(fake, 'gdb'), '#!/bin/sh\nexit 1\n');
    chmodSync(path.join(fake, 'gdb'), 0o755);
    directories.unshift(fake);
  }
  process.env.PATH = directories.join(path.delimiter);
  try {
    return await body();
  } finally {
    process.env.PATH = saved;
  }
}
