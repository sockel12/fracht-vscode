import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { parseMetadataDocument } from '../../src/core/metadata';
import { testId } from '../../src/core/testNodes';
import type { RecordedEvent, TestItemSnapshot, TestRunRecord } from '../../src/testExplorer';
import { frachtApi, openFixture, root, sleep, waitFor, waitForSnapshot } from '../integration/helpers';

// Runs only with FRACHT_TEST_WORKSPACES_FRACHT, the path of a real fracht 0.6.0 or newer, on a copy
// of test/fixtures/real-workspace (see CONTRIBUTING.md).
const dir = (...parts: string[]): string => path.join(root(), ...parts);
const fracht = (cwd: string, ...args: string[]): string => execFileSync('fracht', args, { cwd, encoding: 'utf8' });

function labels(items: readonly TestItemSnapshot[]): string[] {
  return items.flatMap((item) => [item.label, ...labels(item.children)]);
}

function results(record: TestRunRecord): RecordedEvent[] {
  return record.events.filter((event) => event.state !== 'enqueued' && event.state !== 'started');
}

async function runTask(name: string): Promise<number | undefined> {
  const tasks = await vscode.tasks.fetchTasks({ type: 'fracht' });
  const task = tasks.find((candidate) => candidate.name === name);
  assert.ok(task, `no task ${name}; have ${tasks.map((candidate) => candidate.name).join(', ')}`);
  const ended = new Promise<number | undefined>((resolve) => {
    const listener = vscode.tasks.onDidEndTaskProcess((event) => {
      if (event.execution.task.name === name) {
        listener.dispose();
        resolve(event.exitCode);
      }
    });
  });
  await vscode.tasks.executeTask(task);
  return ended;
}

function buildProblems(file: string): vscode.Diagnostic[] {
  return vscode.languages
    .getDiagnostics(vscode.Uri.file(file))
    .filter((diagnostic) => diagnostic.severity <= vscode.DiagnosticSeverity.Warning);
}

async function replaceText(uri: vscode.Uri, text: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(uri, new vscode.Range(0, 0, document.lineCount, 0), text);
  assert.ok(await vscode.workspace.applyEdit(edit));
}

function replaceInFile(file: string, from: string, to: string): void {
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes(from), `${file} has no ${from}`);
  writeFileSync(file, text.replace(from, to));
}

suite('a workspace with a real fracht', () => {
  const topName = (): string => path.basename(root());

  test('finds the members, the excluded package and the top, and says nothing', async () => {
    const snapshot = await waitForSnapshot(
      await frachtApi(),
      'members known',
      (s) => s.fracht?.kind === 'ready' && s.workspaces.length > 0,
      60_000,
    );
    assert.deepEqual(snapshot.messages, []);
    assert.deepEqual(snapshot.workspaces, [{ directory: root(), virtual: true, members: ['app', 'core'] }]);
    assert.deepEqual(snapshot.packages, [dir('app'), dir('libs', 'core'), dir('libs', 'old')]);
    assert.deepEqual(snapshot.targets, [root(), dir('app'), dir('libs', 'core'), dir('libs', 'old')]);
    const tasks = (await vscode.tasks.fetchTasks({ type: 'fracht' })).map((task) => task.name);
    for (const name of [`build (${topName()})`, 'build (app)', 'build (core)', 'build (old)']) {
      assert.ok(tasks.includes(name), `no task ${name}; have ${tasks.join(', ')}`);
    }
  });

  test('parses the metadata of the top and of every package', function () {
    this.timeout(120_000);
    // fracht reads the run environment of dependencies only once it has resolved them into Fracht.lock.
    fracht(dir(), 'build');
    for (const directory of [dir(), dir('app'), dir('libs', 'core'), dir('libs', 'old')]) {
      const text = fracht(directory, 'metadata');
      const parsed = parseMetadataDocument(text);
      assert.ok(parsed.ok, JSON.stringify(parsed));
      if (parsed.document.kind === 'workspace') {
        assert.equal(directory, root());
        assert.equal(parsed.document.workspace.members.length, 2);
      } else if (directory === dir('app')) {
        assert.deepEqual(parsed.document.metadata.runEnvironment, { CORE_ONLY: 'core-value', SHOP_DATA: 'from-app' });
      } else if (directory === dir('libs', 'core')) {
        assert.deepEqual(parsed.document.metadata.runEnvironment, { CORE_ONLY: 'core-value', SHOP_DATA: 'from-core' });
      }
    }
  });

  test('the language server finds a mistake in a member and not in the manifests that are right', async () => {
    const api = await frachtApi();
    const top = await openFixture('Fracht.toml');
    const app = await openFixture(path.join('app', 'Fracht.toml'));
    const core = await openFixture(path.join('libs', 'core', 'Fracht.toml'));
    await waitFor('the language server', () => api.snapshot().server === 'running');
    await sleep(3000);
    for (const document of [top, app, core]) {
      assert.deepEqual(vscode.languages.getDiagnostics(document.uri), [], document.uri.fsPath);
    }
    const original = core.getText();
    await replaceText(core.uri, original.replace('[dependencies]', 'library = "sharedd"\n\n[dependencies]'));
    const found = await waitFor('a diagnostic for library = "sharedd"', () => {
      const diagnostics = vscode.languages.getDiagnostics(core.uri);
      return diagnostics.length > 0 ? diagnostics : undefined;
    });
    assert.match(found[0]?.message ?? '', /sharedd/);
    await replaceText(core.uri, original);
    await waitFor('no diagnostic after the repair', () => vscode.languages.getDiagnostics(core.uri).length === 0);
  });

  test('keeps one compile_commands.json, at the top, and refreshes it once for a new file', async () => {
    const api = await frachtApi();
    const compdb = dir('build', 'compile_commands.json');
    await waitFor('compile_commands.json', () => existsSync(compdb), 90_000);
    assert.ok(!existsSync(dir('app', 'build')));
    assert.ok(!existsSync(dir('libs', 'core', 'build')));
    for (const [member, source] of [
      [dir('app', 'src'), 'extra.cpp'],
      [dir('libs', 'core', 'src'), 'extra_core.cpp'],
    ] as const) {
      const before = api.snapshot().compileCommandsRuns;
      writeFileSync(path.join(member, source), 'int extra() { return 1; }\n');
      await waitFor('a refresh', () => api.snapshot().compileCommandsRuns > before, 60_000);
      await sleep(3000);
      assert.equal(api.snapshot().compileCommandsRuns, before + 1, `one refresh for ${source}`);
      const files: unknown = JSON.parse(readFileSync(compdb, 'utf8'));
      assert.ok(JSON.stringify(files).includes(source), `${source} is in the compile database`);
    }
  });

  test('builds from the top and from a member, and reports each problem once', async () => {
    const coreSource = dir('libs', 'core', 'src', 'core.cpp');
    const appSource = dir('app', 'src', 'app.cpp');
    assert.equal(await runTask(`build (${topName()})`), 0);
    assert.equal(await runTask('build (app)'), 0);

    replaceInFile(coreSource, 'std::string greeting() {', 'std::string greeting() {\n    int unused_variable = 3;');
    assert.equal(await runTask(`build (${topName()})`), 0);
    await sleep(2000);
    assert.equal(buildProblems(coreSource).length, 1, 'the warning once');
    assert.equal(await runTask('build (core)'), 0);
    await sleep(1500);
    assert.equal(buildProblems(coreSource).length, 1, 'still once after building the member');
    replaceInFile(coreSource, '\n    int unused_variable = 3;', '');

    replaceInFile(appSource, 'return "Hello from app!";', 'return missing_name;');
    for (const task of ['build (app)', `build (${topName()})`]) {
      assert.notEqual(await runTask(task), 0);
      await sleep(2000);
      const errors = buildProblems(appSource);
      assert.equal(errors.length, 1, `${task}: ${JSON.stringify(errors.map((error) => error.message))}`);
      assert.equal(errors[0]?.severity, vscode.DiagnosticSeverity.Error);
    }
    replaceInFile(appSource, 'return missing_name;', 'return "Hello from app!";');
    assert.equal(await runTask(`build (${topName()})`), 0);
  });

  test('one profile choice holds for the whole workspace', async () => {
    const api = await frachtApi();
    await openFixture(path.join('app', 'src', 'main.cpp'));
    await vscode.commands.executeCommand('fracht.selectProfile', 'release');
    await waitFor('release in the status bar', () => (api.snapshot().selectionStatus ?? '').includes('release'));
    await openFixture(path.join('libs', 'core', 'src', 'core.cpp'));
    await waitFor('release for a second member', () => (api.snapshot().selectionStatus ?? '').includes('release'));
  });

  test('runs the tests of every member in the Testing view, with the run environment', async () => {
    const tests = (await frachtApi()).tests();
    await tests.refresh();
    await waitFor(
      'tests of both members',
      () => {
        const names = labels(tests.tree());
        return names.includes('app') && names.includes('core');
      },
      120_000,
    );
    for (const [name, directory] of [
      ['app', dir('app')],
      ['core', dir('libs', 'core')],
    ] as const) {
      const program = testId({ kind: 'program', directory, program: name });
      await tests.resolve(program);
      const record = await tests.run([program], 'run').done;
      const finished = results(record);
      assert.ok(finished.length >= 2, `${name}: ${JSON.stringify(finished)}`);
      assert.ok(
        finished.every((event) => event.state === 'passed'),
        JSON.stringify(finished),
      );
      const env = testId({ kind: 'case', directory, program: name, suite: 'Env', name: 'ShopDataIsSet' });
      assert.ok(
        finished.some((event) => event.id === env),
        `${name}: Env.ShopDataIsSet did not run`,
      );
    }
  });
});
