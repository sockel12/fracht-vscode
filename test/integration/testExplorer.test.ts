import * as assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { testId, type TestNode } from '../../src/core/testNodes';
import type { RecordedEvent, TestItemSnapshot, TestRunRecord, TestsApi } from '../../src/testExplorer';
import {
  calls,
  frachtApi,
  openFixture,
  root,
  sleep,
  TEST_PROGRAM_CALLS,
  variablesOf,
  withGdb,
  waitFor,
  waitForSnapshot,
  WITH_REAL_FRACHT,
} from './helpers';

const DEBUGGERS = process.env.FRACHT_TEST_DEBUGGERS ?? '';
const SESSIONS = process.env.FRACHT_TEST_DEBUG_SESSIONS ?? '';

function sessions(): Record<string, unknown>[] {
  if (!existsSync(SESSIONS)) {
    return [];
  }
  return readFileSync(SESSIONS, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line): unknown => JSON.parse(line))
    .filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null);
}

const programNode = (): TestNode => ({ kind: 'program', directory: root(), program: 'hello' });
const suiteNode = (name: string): TestNode => ({ kind: 'suite', directory: root(), program: 'hello', suite: name });
const caseNode = (suiteName: string, name: string): TestNode => ({
  kind: 'case',
  directory: root(),
  program: 'hello',
  suite: suiteName,
  name,
});
const SOURCE = (): string => path.join(root(), 'tests', 'sample_test.cpp');
const BUILT = (): string => path.join(root(), 'build', 'dev', 'bin', 'hello-tests');

function find(items: readonly TestItemSnapshot[], node: TestNode): TestItemSnapshot | undefined {
  const id = testId(node);
  for (const item of items) {
    if (item.id === id) {
      return item;
    }
    const inside = find(item.children, node);
    if (inside !== undefined) {
      return inside;
    }
  }
  return undefined;
}

function final(record: TestRunRecord, node: TestNode): RecordedEvent | undefined {
  const id = testId(node);
  return record.events
    .filter((event) => event.id === id && event.state !== 'enqueued' && event.state !== 'started')
    .at(-1);
}

function options(value: object | undefined, directory = root()): void {
  const file = path.join(directory, 'fake-fracht.json');
  if (value === undefined) {
    rmSync(file, { force: true });
  } else {
    writeFileSync(file, JSON.stringify(value));
  }
}

const programCalls = (before: number): readonly string[][] =>
  calls(TEST_PROGRAM_CALLS)
    .slice(before)
    .map((call) => [...call.args]);

suite('test explorer', () => {
  let tests: TestsApi;

  suiteSetup(async function () {
    if (WITH_REAL_FRACHT) {
      this.skip();
    }
    const api = await frachtApi();
    await waitForSnapshot(
      api,
      'fracht found and packages known',
      (s) => s.fracht?.kind === 'ready' && s.packages.length > 1,
    );
    tests = api.tests();
    rmSync(BUILT(), { force: true });
    options(undefined);
  });

  teardown(() => {
    options(undefined);
  });

  // The other suites count the calls of fracht; the Testing view would add its own.
  suiteTeardown(() => {
    if (!WITH_REAL_FRACHT) {
      tests.forget();
    }
  });

  test('showing the Testing view builds nothing', async () => {
    const before = calls().length;
    await vscode.commands.executeCommand('workbench.view.testing.focus');
    await sleep(3000);
    const made = calls().slice(before);
    console.log(`fracht called while the Testing view opened: ${JSON.stringify(made.map((call) => call.args))}`);
    assert.deepEqual(
      made.filter((call) => call.args[0] === 'test' || call.args[0] === 'build'),
      [],
    );
    assert.equal(existsSync(BUILT()), false);
  });

  test('before the first build: the test programs from the metadata, and no build', async () => {
    assert.equal(tests.hasRunProfiles(), true);
    const before = calls().length;
    await tests.resolve();
    const tree = tests.tree();
    // Two packages in the workspace, so packages come first; zip has no tests.
    assert.deepEqual(
      tree.map((item) => item.label),
      ['hello'],
    );
    const item = find(tree, programNode());
    assert.equal(item?.canResolveChildren, true);
    assert.equal(item.file, path.join(root(), 'tests', 'smoke.cpp'));
    assert.deepEqual(item.children, []);
    assert.deepEqual(
      calls()
        .slice(before)
        .map((call) => call.args[0]),
      ['metadata', 'metadata'],
    );
  });

  test('expanding a test program builds it and lists its suites and tests with their places', async () => {
    const before = calls().length;
    const programsBefore = calls(TEST_PROGRAM_CALLS).length;
    await tests.resolve(testId(programNode()));
    assert.deepEqual(
      calls()
        .slice(before)
        .filter((call) => !('program' in call) && call.args[0] === 'test')
        .map((call) => call.args),
      [['test', '--no-run', '--message-format', 'json']],
    );
    assert.equal(programCalls(programsBefore)[0]?.[0], '--gtest_list_tests');
    const tree = tests.tree();
    const hello = find(tree, programNode());
    assert.deepEqual(
      hello?.children.map((child) => child.label),
      [
        'Greeting',
        'Arithmetic',
        'Counter',
        'Sizes/0',
        'Sizes/1',
        'Sizes/2',
        'Numbers/Shapes/0',
        'Numbers/Shapes/1',
        'Numbers/Shapes/2',
        'Later',
        'Slow',
        'Crash',
        'Small/Parity',
      ],
    );
    assert.equal(find(tree, suiteNode('Sizes/1'))?.description, 'TypeParam = int');
    const parameterized = find(tree, caseNode('Small/Parity', 'IsEven/1'));
    assert.deepEqual(
      { description: parameterized?.description, file: parameterized?.file, line: parameterized?.line },
      { description: 'GetParam() = 3', file: SOURCE(), line: 44 },
    );
    assert.equal(find(tree, caseNode('Greeting', 'DISABLED_Later'))?.description, 'disabled');
  });

  test('a run of a suite reports a pass and a failure with its place, expected and actual', async () => {
    const programsBefore = calls(TEST_PROGRAM_CALLS).length;
    const record = await tests.run([testId(suiteNode('Greeting'))], 'run').done;
    assert.equal(final(record, caseNode('Greeting', 'SaysHello'))?.state, 'passed');
    const failed = final(record, caseNode('Greeting', 'IsShort'));
    assert.equal(failed?.state, 'failed');
    assert.equal(failed.duration, 0);
    assert.deepEqual(failed.messages?.[0], {
      text: 'Expected equality of these values:\n  std::string("Hi")\n    Which is: "Hi"\n  greeting()\n    Which is: "Hello"',
      file: SOURCE(),
      line: 18,
      expected: '"Hi"',
      actual: '"Hello"',
    });
    assert.equal(final(record, caseNode('Greeting', 'DISABLED_Later')), undefined);
    assert.match(record.output, /greeting is Hello/);
    const ran = programCalls(programsBefore).filter((args) => args[0] !== '--gtest_list_tests');
    assert.deepEqual(ran[0]?.slice(0, 2), ['--gtest_filter=Greeting.*', '--gtest_color=yes']);
    assert.match(ran[0][2] ?? '', /^--gtest_output=json:/);
  });

  test('one parameterized test, and a disabled one by itself', async () => {
    const programsBefore = calls(TEST_PROGRAM_CALLS).length;
    const record = await tests.run(
      [testId(caseNode('Small/Parity', 'IsEven/1')), testId(caseNode('Greeting', 'DISABLED_Later'))],
      'run',
    ).done;
    assert.equal(final(record, caseNode('Small/Parity', 'IsEven/1'))?.state, 'failed');
    assert.equal(final(record, caseNode('Greeting', 'DISABLED_Later'))?.state, 'failed');
    const ran = programCalls(programsBefore).filter((args) => args[0] !== '--gtest_list_tests');
    assert.deepEqual(ran[0]?.slice(0, 2), [
      '--gtest_filter=Greeting.DISABLED_Later:Small/Parity.IsEven/1',
      '--gtest_also_run_disabled_tests',
    ]);
  });

  test('a test run from the Testing view, and the listing before it, get the run environment of fracht metadata', async () => {
    const modules = (before: number): unknown[] =>
      calls(TEST_PROGRAM_CALLS)
        .slice(before)
        .map((call) => ('module' in call ? call.module : undefined));
    let before = calls(TEST_PROGRAM_CALLS).length;
    await tests.run([testId(caseNode('Greeting', 'SaysHello'))], 'run').done;
    assert.ok(modules(before).length > 0);
    assert.ok(modules(before).every((value) => value === null));
    options({ 'run-environment': { OUR_MODULE_PATH: '/our' } });
    await tests.refresh();
    before = calls(TEST_PROGRAM_CALLS).length;
    await tests.run([testId(caseNode('Greeting', 'SaysHello'))], 'run').done;
    const seen = modules(before);
    assert.ok(seen.length >= 2);
    assert.ok(seen.every((value) => value === '/our'));
    assert.ok(programCalls(before).some((args) => args[0] === '--gtest_list_tests'));
  });

  test('a test run from the Testing view gets values of the run environment that contain ${...} as they are', async () => {
    const literal = '${env:HOME}:${command:fracht.test.nothing}:${config:editor.fontSize}';
    options({ 'run-environment': { OUR_MODULE_PATH: literal } });
    await tests.refresh();
    const before = calls(TEST_PROGRAM_CALLS).length;
    await tests.run([testId(caseNode('Greeting', 'SaysHello'))], 'run').done;
    const seen = calls(TEST_PROGRAM_CALLS)
      .slice(before)
      .map((call) => ('module' in call ? call.module : undefined));
    assert.ok(seen.length >= 2);
    assert.ok(seen.every((value) => value === literal));
  });

  test('Run All of the Testing view runs each test program whole', async () => {
    const before = tests.runs().length;
    const programsBefore = calls(TEST_PROGRAM_CALLS).length;
    await vscode.commands.executeCommand('testing.runAll');
    const record = await waitFor('the run to end', () => tests.runs()[before]?.ended && tests.runs()[before]);
    assert.equal(final(record, caseNode('Counter', 'StartsAtZero'))?.state, 'passed');
    assert.equal(final(record, caseNode('Later', 'IsSkipped'))?.state, 'skipped');
    const ran = programCalls(programsBefore).filter((args) => args[0] !== '--gtest_list_tests');
    assert.deepEqual(ran[0]?.slice(0, 1), ['--gtest_color=yes']);
  });

  test('a failed build marks the requested tests as errored and runs nothing', async () => {
    options({ test: ['template-error'] });
    const programsBefore = calls(TEST_PROGRAM_CALLS).length;
    const record = await tests.run([testId(suiteNode('Arithmetic'))], 'run').done;
    const errored = final(record, suiteNode('Arithmetic'));
    assert.equal(errored?.state, 'errored');
    assert.equal(
      errored.messages?.[0]?.text,
      '`fracht test --no-run` failed for package `hello`, so no test ran. The errors are in the Problems view and in the terminal of the task "build tests".',
    );
    assert.deepEqual(programCalls(programsBefore), []);
  });

  test('a crash fails the test that ran; the tests after it get no result', async () => {
    options({ googletest: { crash: true } });
    const record = await tests.run([testId(programNode())], 'run').done;
    const crashed = final(record, caseNode('Crash', 'Aborts'));
    assert.equal(crashed?.state, 'failed');
    assert.equal(
      crashed.messages?.at(-1)?.text,
      'The test program ended while this test ran: it was ended by signal SIGABRT.\nabout to crash',
    );
    assert.equal(final(record, caseNode('Slow', 'TakesItsTime'))?.state, 'passed');
    assert.equal(final(record, caseNode('Small/Parity', 'IsEven/0')), undefined);
  });

  test('stopping a run stops the test program and what it started', async () => {
    options({ googletest: { slow: true } });
    const pids = path.join(root(), 'build', 'fake-gtest.json');
    rmSync(pids, { force: true });
    const running = tests.run([testId(suiteNode('Slow'))], 'run');
    const started = await waitFor('the slow test to start', () => existsSync(pids) && readFileSync(pids, 'utf8'));
    const ids: unknown = JSON.parse(started);
    running.cancel();
    const record = await running.done;
    const alive = (pid: unknown): boolean => {
      try {
        process.kill(Number(pid), 0);
        return true;
      } catch {
        return false;
      }
    };
    const field = (key: string): unknown =>
      typeof ids === 'object' && ids !== null ? new Map<string, unknown>(Object.entries(ids)).get(key) : undefined;
    const testProgram = field('program');
    const child = field('child');
    await waitFor('both to end', () => !alive(testProgram) && !alive(child), 10_000);
    assert.equal(final(record, caseNode('Slow', 'TakesItsTime')), undefined);
    assert.ok(
      record.events.some((event) => event.id === testId(caseNode('Slow', 'TakesItsTime')) && event.state === 'started'),
    );
  });

  test('debugging one test starts the chosen debugger on the test program with the filter', async function () {
    if (DEBUGGERS !== 'stand-ins') {
      this.skip();
    }
    await vscode.workspace
      .getConfiguration('fracht')
      .update('debug.debugger', 'codelldb', vscode.ConfigurationTarget.Global);
    try {
      const before = sessions().length;
      const record = await tests.run([testId(caseNode('Small/Parity', 'IsEven/1'))], 'debug').done;
      const session = await waitFor('the stand-in debugger', () => sessions()[before]);
      assert.equal(session.type, 'lldb');
      assert.equal(session.program, BUILT());
      assert.equal(session.cwd, root());
      assert.ok(Array.isArray(session.args));
      assert.equal(session.args[0], '--gtest_filter=Small/Parity.IsEven/1');
      assert.match(String(session.args[1]), /^--gtest_output=json:/);
      assert.ok(record.ended);
      assert.ok(record.events.some((event) => event.state === 'started'));
    } finally {
      await vscode.workspace
        .getConfiguration('fracht')
        .update('debug.debugger', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  for (const chosen of ['codelldb', 'lldb-dap', 'cpptools']) {
    test(`a test debugged with ${chosen} gets the run environment of fracht metadata`, async function () {
      if (DEBUGGERS !== 'stand-ins') {
        this.skip();
      }
      await vscode.workspace
        .getConfiguration('fracht')
        .update('debug.debugger', chosen, vscode.ConfigurationTarget.Global);
      try {
        options({ 'run-environment': { QT_PLUGIN_PATH: '/qt/plugins', OUR_MODULE_PATH: '/our' } });
        const before = sessions().length;
        await withGdb(true, () => tests.run([testId(caseNode('Greeting', 'SaysHello'))], 'debug').done);
        const session = await waitFor('the stand-in debugger', () => sessions()[before]);
        assert.deepEqual(variablesOf(session), { OUR_MODULE_PATH: '/our', QT_PLUGIN_PATH: '/qt/plugins' });
      } finally {
        await vscode.workspace
          .getConfiguration('fracht')
          .update('debug.debugger', undefined, vscode.ConfigurationTarget.Global);
      }
    });
  }

  test('a test debugged gets values of the run environment that contain ${...} as they are', async function () {
    if (DEBUGGERS !== 'stand-ins') {
      this.skip();
    }
    const literal = '${env:HOME}:${command:fracht.test.nothing}:${config:editor.fontSize}';
    await vscode.workspace
      .getConfiguration('fracht')
      .update('debug.debugger', 'codelldb', vscode.ConfigurationTarget.Global);
    try {
      options({ 'run-environment': { OUR_MODULE_PATH: literal } });
      const before = sessions().length;
      await tests.run([testId(caseNode('Greeting', 'SaysHello'))], 'debug').done;
      const session = await waitFor('the stand-in debugger', () => sessions()[before]);
      assert.deepEqual(variablesOf(session), { OUR_MODULE_PATH: literal });
    } finally {
      await vscode.workspace
        .getConfiguration('fracht')
        .update('debug.debugger', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  test('a test debugged without run-environment in the metadata gets no variables', async function () {
    if (DEBUGGERS !== 'stand-ins') {
      this.skip();
    }
    await vscode.workspace
      .getConfiguration('fracht')
      .update('debug.debugger', 'codelldb', vscode.ConfigurationTarget.Global);
    try {
      const before = sessions().length;
      await tests.run([testId(caseNode('Greeting', 'SaysHello'))], 'debug').done;
      const session = await waitFor('the stand-in debugger', () => sessions()[before]);
      assert.deepEqual(session.env, {});
    } finally {
      await vscode.workspace
        .getConfiguration('fracht')
        .update('debug.debugger', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  test('debugging without a debugger says what to install', async function () {
    if (DEBUGGERS !== 'none') {
      this.skip();
    }
    const record = await tests.run([testId(caseNode('Greeting', 'SaysHello'))], 'debug').done;
    assert.equal(final(record, caseNode('Greeting', 'SaysHello'))?.state, 'errored');
    const api = await frachtApi();
    assert.match(api.snapshot().messages.at(-1) ?? '', /^No debugger for C\+\+ is installed/);
  });

  test('with a target, a test program for another machine is reported in fracht words', async () => {
    await openFixture('src/main.cpp');
    await vscode.commands.executeCommand('fracht.selectTarget', 'aarch64-linux-gnu');
    try {
      const record = await tests.run([testId(programNode())], 'run').done;
      const errored = final(record, programNode());
      assert.equal(errored?.state, 'errored');
      assert.match(
        errored.messages?.[0]?.text ?? '',
        /^The tests of .* cannot be listed|^cannot run .*\n {2}it was built for aarch64-linux-gnu and cannot run on this machine; copy it to a machine of that target and run it there$/,
      );
      assert.match(errored.messages?.[0]?.text ?? '', /it was built for aarch64-linux-gnu/);
      const debugged = await tests.run([testId(programNode())], 'debug').done;
      assert.match(
        final(debugged, programNode())?.messages?.[0]?.text ?? '',
        /^fracht does not debug a program built for the target aarch64-linux-gnu/,
      );
    } finally {
      await openFixture('src/main.cpp');
      await vscode.commands.executeCommand('fracht.selectTarget', null);
    }
  });

  test('a package that appears gets its tests; one without googletest passes or fails by its exit code; it goes again', async () => {
    // Moved in whole, as a checkout or a copy brings it.
    const staged = path.join(root(), '..', 'extra-staged');
    const extra = path.join(root(), 'extra');
    mkdirSync(path.join(staged, 'tests'), { recursive: true });
    mkdirSync(path.join(staged, 'src'), { recursive: true });
    writeFileSync(path.join(staged, 'tests', 'check.cpp'), 'int main() { return 0; }\n');
    writeFileSync(path.join(staged, 'Fracht.toml'), '[package]\nname = "extra"\nversion = "0.1.0"\n');
    renameSync(staged, extra);
    const node: TestNode = { kind: 'program', directory: extra, program: 'extra' };
    try {
      const item = await waitFor('the package extra', () => find(tests.tree(), node));
      assert.equal(item.description, 'one test');
      assert.equal(item.canResolveChildren, false);
      let record = await tests.run([testId(node)], 'run').done;
      assert.equal(final(record, node)?.state, 'passed');
      assert.match(record.output, /fake test program extra: checked, OUR_MODULE_PATH=\n/);
      options({ 'run-environment': { OUR_MODULE_PATH: '/our' } }, extra);
      record = await tests.run([testId(node)], 'run').done;
      assert.match(record.output, /fake test program extra: checked, OUR_MODULE_PATH=\/our\n/);
      options({ 'plain-exit-code': 3 }, extra);
      record = await tests.run([testId(node)], 'run').done;
      assert.deepEqual(
        final(record, node)?.messages?.map((message) => message.text),
        ['The test program failed: it exited with code 3.'],
      );
    } finally {
      rmSync(extra, { recursive: true, force: true });
    }
    await waitFor('the package extra to go', () => find(tests.tree(), node) === undefined);
  });
});
