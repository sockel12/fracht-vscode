import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';

export interface FakeFracht {
  readonly version?: string;
  readonly lsp?: 'serve' | 'crash';
}

export const FAKE_FRACHT_MAIN = path.join(__dirname, 'main.js');

function shellWord(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

// Writes `<directory>/fracht`, a shell script that runs the fake with the JavaScript runtime at
// `nodeProgram`. Inside VS Code that is the Electron binary, which acts as Node with
// ELECTRON_RUN_AS_NODE, so the tests need no Node of their own in PATH.
export function writeFakeFracht(directory: string, fake: FakeFracht, nodeProgram = process.execPath): string {
  mkdirSync(directory, { recursive: true });
  const program = path.join(directory, 'fracht');
  const environment = [
    `FAKE_FRACHT_VERSION=${shellWord(fake.version ?? '0.4.0')}`,
    `FAKE_FRACHT_LSP=${shellWord(fake.lsp ?? 'serve')}`,
    'ELECTRON_RUN_AS_NODE=1',
  ].join(' ');
  writeFileSync(
    program,
    `#!/bin/sh\n${environment} exec ${shellWord(nodeProgram)} ${shellWord(FAKE_FRACHT_MAIN)} "$@"\n`,
  );
  chmodSync(program, 0o755);
  return program;
}

export function writeLauncherFor(directory: string, realProgram: string): string {
  mkdirSync(directory, { recursive: true });
  const program = path.join(directory, 'fracht');
  writeFileSync(program, `#!/bin/sh\nexec ${shellWord(realProgram)} "$@"\n`);
  chmodSync(program, 0o755);
  return program;
}
