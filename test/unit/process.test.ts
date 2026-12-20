import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { isExecutableFile, runCommand } from '../../src/process';
import { writeFakeFracht } from '../fake-fracht/launcher';

const directory = mkdtempSync(path.join(os.tmpdir(), 'fracht-vscode-unit-'));
after(() => {
  rmSync(directory, { recursive: true, force: true });
});

test('runs a program with its arguments and no shell', async () => {
  const program = writeFakeFracht(path.join(directory, 'fake'), { version: '0.4.7' });
  const result = await runCommand({ program, args: ['--version'] }, 10_000);
  assert.deepEqual(result, {
    kind: 'exited',
    exitCode: 0,
    signal: null,
    stdout: 'fracht 0.4.7 (fake 2026-12-20)\n',
    stderr: '',
  });
});

test('passes an argument with shell characters through unchanged', async () => {
  const result = await runCommand(
    { program: process.execPath, args: ['-e', 'console.log(process.argv[1])', '$(echo no); *'] },
    10_000,
  );
  assert.equal(result.kind === 'exited' ? result.stdout : undefined, '$(echo no); *\n');
});

test('reports the exit code', async () => {
  const result = await runCommand({ program: process.execPath, args: ['-e', 'process.exit(2)'] }, 10_000);
  assert.equal(result.kind === 'exited' ? result.exitCode : undefined, 2);
});

test('runs in the working directory it is given', async () => {
  const result = await runCommand(
    { program: process.execPath, args: ['-e', 'console.log(process.cwd())'] },
    10_000,
    directory,
  );
  assert.equal(result.kind === 'exited' ? result.stdout.trim() : undefined, realpathSync(directory));
});

test('reports a program that does not exist', async () => {
  const result = await runCommand({ program: path.join(directory, 'missing'), args: [] }, 10_000);
  assert.equal(result.kind === 'spawn-failed' ? result.code : undefined, 'ENOENT');
});

test('isExecutableFile', () => {
  const plain = path.join(directory, 'plain');
  writeFileSync(plain, '');
  assert.equal(isExecutableFile(plain), false);
  assert.equal(isExecutableFile(directory), false);
  assert.equal(isExecutableFile(writeFakeFracht(path.join(directory, 'fake'), {})), true);
});
