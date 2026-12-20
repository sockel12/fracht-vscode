import * as assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  calls,
  frachtApi,
  openFixture,
  root,
  sleep,
  waitFor,
  waitForCall,
  waitForSnapshot,
  WITH_REAL_FRACHT,
} from './helpers';

suite('commands and tasks', () => {
  suiteSetup(async function () {
    if (WITH_REAL_FRACHT) {
      // These tests read what the fake fracht records about its calls.
      this.skip();
    }
    await waitForSnapshot(
      await frachtApi(),
      'fracht found and packages known',
      (s) => s.fracht?.kind === 'ready' && s.packages.length > 0,
    );
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('finds the packages, not the copies in build/ and vendor/', async () => {
    const snapshot = (await frachtApi()).snapshot();
    assert.deepEqual(snapshot.packages, [root(), path.join(root(), 'libs', 'zip')]);
  });

  test('every contributed command is registered', async () => {
    const manifest: unknown = JSON.parse(readFileSync(path.join(__dirname, '../../../package.json'), 'utf8'));
    const text = JSON.stringify(manifest);
    const contributed = [...text.matchAll(/"command":"(fracht\.[A-Za-z]+)"/g)].map((match) => match[1]);
    const registered = await vscode.commands.getCommands(true);
    for (const command of contributed) {
      assert.ok(command !== undefined && registered.includes(command), `${String(command)} is registered`);
    }
  });

  test('build runs as a task in the package of the active editor', async () => {
    await openFixture('src/main.cpp');
    const before = calls().length;
    const exitCode: unknown = await vscode.commands.executeCommand('fracht.build');
    assert.equal(exitCode, 0);
    const call = await waitForCall('fracht build', (c) => c.args[0] === 'build', before);
    assert.deepEqual(call, { args: ['build', '--message-format', 'json'], cwd: root() });
  });

  test('the package of the active editor decides where a command runs; test builds, then runs', async () => {
    await openFixture('libs/zip/src/zip.cpp');
    const before = calls().length;
    const exitCode: unknown = await vscode.commands.executeCommand('fracht.test');
    assert.equal(exitCode, 0);
    const zip = path.join(root(), 'libs', 'zip');
    assert.deepEqual(
      calls()
        .slice(before)
        .filter((c) => c.args[0] === 'test'),
      [
        { args: ['test', '--no-run', '--message-format', 'json'], cwd: zip },
        { args: ['test'], cwd: zip },
      ],
    );
  });

  test('profile and target from the selection reach the command and the status bar', async () => {
    const api = await frachtApi();
    await openFixture('src/main.cpp');
    await vscode.commands.executeCommand('fracht.selectProfile', 'release');
    await vscode.commands.executeCommand('fracht.selectTarget', 'aarch64-linux-gnu');
    assert.match(
      api.snapshot().selectionStatus ?? '',
      new RegExp(`${path.basename(root())}: release · aarch64-linux-gnu$`),
    );
    const before = calls().length;
    await vscode.commands.executeCommand('fracht.lint');
    assert.deepEqual((await waitForCall('fracht tidy', (c) => c.args[0] === 'tidy', before)).args, [
      'tidy',
      '--message-format',
      'json',
      '--release',
      '--target',
      'aarch64-linux-gnu',
    ]);
    await vscode.commands.executeCommand('fracht.selectTarget', null);
    await vscode.commands.executeCommand('fracht.selectProfile', 'dev');
    assert.match(api.snapshot().selectionStatus ?? '', new RegExp(`${path.basename(root())}: dev$`));
  });

  test('the task provider offers build as the build task and resolves tasks.json entries', async () => {
    const tasks = await vscode.tasks.fetchTasks({ type: 'fracht' });
    const build = tasks.find((task) => task.name === `build (${path.basename(root())})`);
    assert.equal(build?.group?.id, vscode.TaskGroup.Build.id);
    assert.equal(tasks.find((task) => task.name === 'test (zip)')?.group?.id, vscode.TaskGroup.Test.id);
    // The fixture's .vscode/tasks.json: a file written now is noticed late by some VS Code versions.
    const configured = await waitFor('the task of tasks.json', async () =>
      (await vscode.tasks.fetchTasks({ type: 'fracht' })).find((task) => task.name === 'release build of zip'),
    );
    const before = calls().length;
    await vscode.tasks.executeTask(configured);
    assert.deepEqual(await waitForCall('the configured task', (c) => c.args[0] === 'build', before), {
      args: ['build', '--message-format', 'json', '--release', '-j', '2'],
      cwd: path.join(root(), 'libs', 'zip'),
    });
  });

  test('add and remove a dependency', async () => {
    const api = await frachtApi();
    await openFixture('Fracht.toml');
    assert.deepEqual(await api.dependencyNames(root()), ['answer', 'debug', 'googletest', 'ratio', 'zip']);
    let before = calls().length;
    await vscode.commands.executeCommand('fracht.addDependency', 'fmt', '>=10.2, <11', true);
    assert.deepEqual((await waitForCall('fracht add', (c) => c.args[0] === 'add', before)).args, [
      'add',
      'fmt@>=10.2, <11',
      '--dev',
    ]);
    before = calls().length;
    await vscode.commands.executeCommand('fracht.removeDependency', 'googletest');
    assert.deepEqual((await waitForCall('fracht remove', (c) => c.args[0] === 'remove', before)).args, [
      'remove',
      'googletest',
    ]);
  });

  test('new package and init', async () => {
    const parent = path.join(root(), 'new-packages');
    mkdirSync(parent, { recursive: true });
    let before = calls().length;
    void vscode.commands.executeCommand('fracht.newPackage', parent, 'tool', true);
    assert.deepEqual(await waitForCall('fracht new', (c) => c.args[0] === 'new', before), {
      args: ['new', 'tool', '--lib'],
      cwd: parent,
    });
    await waitFor('the new package', () => existsSync(path.join(parent, 'tool', 'Fracht.toml')) || undefined);
    before = calls().length;
    await vscode.commands.executeCommand('fracht.init');
    assert.deepEqual(await waitForCall('fracht init', (c) => c.args[0] === 'init', before), {
      args: ['init'],
      cwd: root(),
    });
  });
});

suite('compile commands', () => {
  suiteSetup(async function () {
    if (WITH_REAL_FRACHT) {
      this.skip();
    }
    await waitForSnapshot(
      await frachtApi(),
      'fracht found',
      (s) => s.fracht?.kind === 'ready' && s.packages.length > 0,
    );
  });

  test('are written once for a package that has none', async () => {
    await waitFor(
      'build/compile_commands.json of both packages',
      () =>
        [root(), path.join(root(), 'libs', 'zip')].every((directory) =>
          existsSync(path.join(directory, 'build', 'compile_commands.json')),
        ) || undefined,
    );
  });

  test('are refreshed offline after a source file is created, and not for files in build/', async () => {
    await sleep(1500);
    const before = calls().length;
    writeFileSync(path.join(root(), 'build', 'dev', 'ignored.cpp'), '');
    await sleep(2000);
    assert.deepEqual(calls().slice(before), [], 'a file in build/ changes nothing');
    writeFileSync(path.join(root(), 'src', 'extra.cpp'), 'int extra() { return 2; }\n');
    assert.deepEqual(await waitForCall('fracht compdb', (c) => c.args[0] === 'compdb', before), {
      args: ['compdb', '--offline'],
      cwd: root(),
    });
  });

  test('a failure shows in the status bar without a message, and clears when it works again', async () => {
    const api = await frachtApi();
    const zip = path.join(root(), 'libs', 'zip');
    const manifest = path.join(zip, 'Fracht.toml');
    const original = readFileSync(manifest, 'utf8');
    const messages = api.snapshot().messages.length;
    appendFileSync(manifest, 'fail-compdb = true\n');
    const failed = await waitForSnapshot(api, 'a failure', (s) => s.compileCommandsFailures[zip] !== undefined);
    assert.match(failed.compileCommandsFailures[zip] ?? '', /TOML parse error/);
    await openFixture('libs/zip/src/zip.cpp');
    await waitForSnapshot(
      api,
      'the warning in the status bar',
      (s) => s.selectionStatus?.startsWith('$(warning)') === true,
    );
    appendFileSync(manifest, '# still broken\n');
    await sleep(2000);
    assert.equal(api.snapshot().messages.length, messages, 'no pop-up');
    writeFileSync(manifest, original);
    await waitForSnapshot(api, 'the failure cleared', (s) => s.compileCommandsFailures[zip] === undefined);
  });

  test('with a Fracht.lock, the refresh may not change it, and fails quietly where it would', async () => {
    const api = await frachtApi();
    const zip = path.join(root(), 'libs', 'zip');
    const lock = path.join(zip, 'Fracht.lock');
    const messages = api.snapshot().messages.length;
    writeFileSync(lock, '# stale\nversion = 1\n');
    try {
      await sleep(1500);
      const before = calls().length;
      writeFileSync(path.join(zip, 'src', 'more.cpp'), '');
      assert.deepEqual(await waitForCall('fracht compdb', (c) => c.args[0] === 'compdb' && c.cwd === zip, before), {
        args: ['compdb', '--offline', '--locked'],
        cwd: zip,
      });
      const failed = await waitForSnapshot(api, 'the failure', (s) => s.compileCommandsFailures[zip] !== undefined);
      assert.match(failed.compileCommandsFailures[zip] ?? '', /Fracht\.lock is out of date/);
      assert.equal(readFileSync(lock, 'utf8'), '# stale\nversion = 1\n');
      assert.equal(api.snapshot().messages.length, messages, 'no pop-up');
    } finally {
      rmSync(lock, { force: true });
    }
    writeFileSync(path.join(zip, 'src', 'even-more.cpp'), '');
    await waitForSnapshot(api, 'the failure cleared', (s) => s.compileCommandsFailures[zip] === undefined);
  });

  test('the setting turns the refresh off', async () => {
    await vscode.workspace
      .getConfiguration('fracht')
      .update('compileCommands.autoRefresh', false, vscode.ConfigurationTarget.Global);
    try {
      await sleep(1500);
      const before = calls().length;
      writeFileSync(path.join(root(), 'src', 'another.cpp'), '');
      await sleep(2500);
      assert.deepEqual(
        calls()
          .slice(before)
          .filter((c) => c.args[0] === 'compdb'),
        [],
      );
    } finally {
      await vscode.workspace
        .getConfiguration('fracht')
        .update('compileCommands.autoRefresh', undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
