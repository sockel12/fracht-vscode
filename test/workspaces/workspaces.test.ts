import * as assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { testId } from '../../src/core/testNodes';
import type { TestItemSnapshot } from '../../src/testExplorer';
import { calls, frachtApi, openFixture, root, sleep, waitFor, waitForSnapshot } from '../integration/helpers';

const dir = (...parts: string[]): string => path.join(root(), ...parts);
// The excluded package libs/old is a package of its own, with a compile_commands.json of its own.
const compdbCalls = (): { cwd: string }[] =>
  calls().filter((call) => call.args[0] === 'compdb' && !call.cwd.endsWith(`${path.sep}old`));

function labels(items: readonly TestItemSnapshot[]): string[] {
  return items.flatMap((item) => [item.label, ...labels(item.children)]);
}

suite('a workspace of fracht 0.6.0 with a top that is no package', () => {
  suiteSetup(async () => {
    const api = await frachtApi();
    await waitForSnapshot(api, 'members known', (s) => s.fracht?.kind === 'ready' && s.workspaces.length > 0);
  });

  test('the members come from fracht, at any depth, and the top is a workspace, not an error', async () => {
    const snapshot = (await frachtApi()).snapshot();
    assert.deepEqual(snapshot.workspaces, [{ directory: root(), virtual: true, members: ['app', 'core'] }]);
    assert.deepEqual(snapshot.packages, [dir('app'), dir('libs', 'core'), dir('libs', 'old')]);
    assert.deepEqual(snapshot.targets, [root(), dir('app'), dir('libs', 'core'), dir('libs', 'old')]);
    assert.deepEqual(snapshot.messages, []);
  });

  test('the Testing view lists the tests of the members, and nothing for the top', async () => {
    const api = await frachtApi();
    await api.tests().refresh();
    const tree = await waitFor('tests of both members', () => {
      const items = api.tests().tree();
      return labels(items).includes('app') && labels(items).includes('core') ? items : undefined;
    });
    assert.ok(
      tree.every((item) => item.error === undefined),
      JSON.stringify(tree),
    );
    assert.ok(!tree.some((item) => item.id === testId({ kind: 'package', directory: root() })));
  });

  test('run uses the program and the directory of the member', async () => {
    await openFixture(path.join('libs', 'core', 'src', 'bin', 'tool.cpp'));
    const before = calls().length;
    assert.equal(await vscode.commands.executeCommand('fracht.run', 'tool'), 0);
    const made = calls()
      .slice(before)
      .filter((call) => call.args[0] === 'build' || call.args[0] === 'run');
    assert.deepEqual(made, [
      { args: ['build', '--message-format', 'json'], cwd: dir('libs', 'core') },
      { args: ['run', '--bin', 'tool'], cwd: dir('libs', 'core') },
    ]);
  });

  test('the tasks of the members run in the member; the top has tasks too', async () => {
    const tasks = await vscode.tasks.fetchTasks({ type: 'fracht' });
    const names = tasks.map((task) => task.name);
    assert.ok(names.includes('build (app)'), names.join(', '));
    assert.ok(names.includes(`build (${path.basename(root())})`), names.join(', '));
    await openFixture(path.join('app', 'src', 'main.cpp'));
    const before = calls().length;
    assert.equal(await vscode.commands.executeCommand('fracht.build'), 0);
    assert.deepEqual(
      calls()
        .slice(before)
        .filter((call) => call.args[0] === 'build'),
      [{ args: ['build', '--message-format', 'json'], cwd: dir('app') }],
    );
  });

  test('the compile database is refreshed once, at the top, for all members', async () => {
    await waitFor('compile_commands.json at the top', () => existsSync(dir('build', 'compile_commands.json')));
    assert.ok(!existsSync(dir('app', 'build', 'compile_commands.json')));
    await sleep(1500);
    assert.deepEqual(
      compdbCalls().map((call) => call.cwd),
      [root()],
    );
    const before = compdbCalls().length;
    writeFileSync(dir('app', 'src', 'extra.cpp'), 'int extra() { return 1; }\n');
    writeFileSync(dir('libs', 'core', 'src', 'extra.cpp'), 'int extra() { return 2; }\n');
    await waitFor('a refresh', () => compdbCalls().length > before);
    await sleep(2000);
    assert.deepEqual(
      compdbCalls()
        .slice(before)
        .map((call) => call.cwd),
      [root()],
    );
  });

  test('a change of the top manifest changes the members', async () => {
    const api = await frachtApi();
    const manifest = dir('Fracht.toml');
    const original = readFileSync(manifest, 'utf8');
    try {
      writeFileSync(manifest, original.replace('members = ["app", "libs/*"]', 'members = ["app"]'));
      await waitForSnapshot(api, 'one member', (s) => s.workspaces[0]?.members.join() === 'app');
      assert.deepEqual(api.snapshot().packages, [dir('app'), dir('libs', 'core'), dir('libs', 'old')]);
      mkdirSync(dir('libs', 'extra', 'src'), { recursive: true });
      writeFileSync(dir('libs', 'extra', 'Fracht.toml'), '[package]\nname = "extra"\n');
      writeFileSync(manifest, original.replace('"libs/*"', '"libs/*", "libs/extra"'));
      await waitForSnapshot(api, 'extra is a member', (s) => s.workspaces[0]?.members.includes('extra') === true);
    } finally {
      writeFileSync(manifest, original);
      rmSync(dir('libs', 'extra'), { recursive: true, force: true });
    }
    await waitForSnapshot(api, 'the members again', (s) => s.workspaces[0]?.members.join() === 'app,core');
  });

  test('a burst of changes of the top manifest leads to one look at the workspace', async () => {
    const api = await frachtApi();
    const manifest = dir('Fracht.toml');
    const original = readFileSync(manifest, 'utf8');
    await sleep(1500);
    const before = calls().length;
    try {
      for (let write = 1; write <= 8; write++) {
        writeFileSync(manifest, `${original}# ${String(write)}\n`);
        await sleep(20);
      }
      await sleep(1500);
      const looks = calls()
        .slice(before)
        .filter((call) => call.args[0] === 'metadata' && call.cwd === root());
      assert.equal(looks.length, 1, JSON.stringify(looks));
    } finally {
      writeFileSync(manifest, original);
    }
    await waitForSnapshot(api, 'the members again', (s) => s.workspaces[0]?.members.join() === 'app,core');
  });
});
