import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { testId, type TestNode } from '../../src/core/testNodes';
import type { RecordedEvent, TestItemSnapshot, TestRunRecord, TestsApi } from '../../src/testExplorer';
import { frachtApi, root, waitFor, waitForSnapshot } from '../integration/helpers';

// Runs only with FRACHT_TEST_FRACHT: the Testing view with a real fracht, in two packages of the
// workspace folder, one with googletest 1.18.0 (C++17) and one with 1.8.1 (C++98).
const DEBUGGER = process.env.FRACHT_TEST_DEBUGGER ?? '';
const TIMEOUT = 300_000;

const PACKAGES = [
  { name: 'new17', googletest: '1.18.0' },
  { name: 'old98', googletest: '1.8.1' },
] as const;

function nodes(name: string): {
  program: TestNode;
  suite: (suite: string) => TestNode;
  test: (suite: string, test: string) => TestNode;
} {
  const directory = path.join(root(), name);
  return {
    program: { kind: 'program', directory, program: name },
    suite: (suite) => ({ kind: 'suite', directory, program: name, suite }),
    test: (suite, test) => ({ kind: 'case', directory, program: name, suite, name: test }),
  };
}

function find(items: readonly TestItemSnapshot[], node: TestNode): TestItemSnapshot | undefined {
  const id = testId(node);
  for (const item of items) {
    const found = item.id === id ? item : find(item.children, node);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

function results(record: TestRunRecord): Map<string, RecordedEvent> {
  const found = new Map<string, RecordedEvent>();
  for (const event of record.events) {
    if (event.state !== 'enqueued' && event.state !== 'started') {
      found.set(event.id, event);
    }
  }
  return found;
}

function show(label: string, record: TestRunRecord): void {
  for (const [id, event] of results(record)) {
    const messages = (event.messages ?? []).map(
      (message) =>
        `\n      ${message.file === undefined ? '' : `${path.basename(message.file)}:${String((message.line ?? 0) + 1)} `}${message.text.split('\n').join(' | ')}${message.expected === undefined ? '' : ` [expected ${message.expected}, actual ${String(message.actual)}]`}`,
    );
    console.log(
      `${label}: ${id} ${event.state}${event.duration === undefined ? '' : ` ${String(event.duration)} ms`}${messages.join('')}`,
    );
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? new Map<string, unknown>(Object.entries(value)).get(key)
    : undefined;
}

const state = (record: TestRunRecord, node: TestNode): string | undefined => results(record).get(testId(node))?.state;

suite('the Testing view with a real fracht', () => {
  let tests: TestsApi;

  suiteSetup(async () => {
    const api = await frachtApi();
    await waitForSnapshot(api, 'fracht found', (s) => s.fracht?.kind === 'ready' && s.packages.length === 2);
    tests = api.tests();
  });

  test('before the first build: two packages, each with its test program', async () => {
    await tests.resolve();
    const tree = tests.tree();
    console.log(`tree: ${JSON.stringify(tree.map((item) => [item.label, item.children.map((child) => child.label)]))}`);
    assert.deepEqual(
      tree.map((item) => item.label),
      ['new17', 'old98'],
    );
    for (const { name } of PACKAGES) {
      assert.equal(find(tree, nodes(name).program)?.canResolveChildren, true);
    }
  });

  for (const { name, googletest } of PACKAGES) {
    const { program, suite: suiteOf, test: testOf } = nodes(name);

    test(`${name} (googletest ${googletest}): expanding builds and lists, with places`, async function () {
      this.timeout(TIMEOUT);
      await tests.resolve(testId(program));
      const tree = tests.tree();
      const item = find(tree, program);
      console.log(
        `${name}: suites ${JSON.stringify(item?.children.map((child) => [child.label, child.description ?? '']))}`,
      );
      const parity = find(tree, testOf('Small/Parity', 'IsEven/1'));
      console.log(
        `${name}: Small/Parity.IsEven/1 at ${String(parity?.file)}:${String((parity?.line ?? -1) + 1)} (${String(parity?.description)})`,
      );
      assert.equal(parity?.line, 44);
      assert.equal(find(tree, suiteOf('Numbers/Shapes/2'))?.description, 'TypeParam = long');
    });

    test(`${name}: run all, then rerun the failed ones`, async function () {
      this.timeout(TIMEOUT);
      const record = await tests.run([testId(program)], 'run').done;
      show(`${name} run all`, record);
      assert.equal(state(record, testOf('Greeting', 'SaysHello')), 'passed');
      assert.equal(state(record, testOf('Greeting', 'IsShort')), 'failed');
      assert.equal(state(record, testOf('Arithmetic', 'Adds')), 'failed');
      assert.equal(state(record, testOf('Small/Parity', 'IsEven/1')), 'failed');
      assert.equal(state(record, testOf('Sizes/2', 'AtLeastOne')), 'passed');
      assert.equal(state(record, testOf('Greeting', 'DISABLED_Later')), undefined);
      const short = results(record).get(testId(testOf('Greeting', 'IsShort')))?.messages?.[0];
      assert.deepEqual([short?.expected, short?.actual, short?.line], ['"Hi"', '"Hello"', 18]);

      const before = tests.runs().length;
      await vscode.commands.executeCommand('testing.reRunFailTests');
      const again = await waitFor(
        'the rerun',
        () => tests.runs()[before]?.ended === true && tests.runs()[before],
        120_000,
      );
      show(`${name} rerun failed`, again);
      // VS Code reruns every test whose last result failed, in any package.
      const rerun = [...results(again).keys()];
      for (const failed of [
        testOf('Arithmetic', 'Adds'),
        testOf('Greeting', 'IsShort'),
        testOf('Small/Parity', 'IsEven/1'),
      ]) {
        assert.ok(rerun.includes(testId(failed)), testId(failed));
      }
      assert.ok(!rerun.includes(testId(testOf('Greeting', 'SaysHello'))));
    });

    test(`${name}: run one test, and a suite`, async function () {
      this.timeout(TIMEOUT);
      const one = await tests.run([testId(testOf('Small/Parity', 'IsEven/1'))], 'run').done;
      show(`${name} run one`, one);
      assert.deepEqual([...results(one).keys()], [testId(testOf('Small/Parity', 'IsEven/1'))]);
      const suite = await tests.run([testId(suiteOf('Small/Parity'))], 'run').done;
      show(`${name} run a suite`, suite);
      assert.deepEqual(
        ['IsEven/0', 'IsEven/1', 'IsEven/2'].map((test) => state(suite, testOf('Small/Parity', test))),
        ['passed', 'failed', 'passed'],
      );
    });

    test(`${name}: a long test is stopped, and its program with it`, async function () {
      this.timeout(TIMEOUT);
      const marker = path.join(root(), name, 'slow.txt');
      writeFileSync(marker, '120\n');
      try {
        const running = tests.run([testId(suiteOf('Slow'))], 'run');
        await waitFor(
          'the slow test to start',
          () =>
            tests
              .runs()
              .at(-1)
              ?.events.some(
                (event) => event.id === testId(testOf('Slow', 'TakesItsTime')) && event.state === 'started',
              ),
          120_000,
        );
        const started = Date.now();
        running.cancel();
        const record = await running.done;
        console.log(`${name}: stopped after ${String(Date.now() - started)} ms`);
        assert.equal(state(record, testOf('Slow', 'TakesItsTime')), undefined);
        const file = path.join(root(), name, 'build', 'dev', 'bin', `${name}-tests`);
        await waitFor('the test program to end', () => {
          try {
            execFileSync('pgrep', ['-f', file]);
            return undefined;
          } catch {
            return true;
          }
        });
      } finally {
        rmSync(marker, { force: true });
      }
    });

    test(`${name}: a crash fails the test that ran`, async function () {
      this.timeout(TIMEOUT);
      const marker = path.join(root(), name, 'crash.txt');
      writeFileSync(marker, '');
      try {
        const record = await tests.run([testId(program)], 'run').done;
        show(`${name} crash`, record);
        assert.equal(state(record, testOf('Crash', 'Aborts')), 'failed');
        assert.equal(state(record, testOf('Small/Parity', 'IsEven/0')), undefined);
      } finally {
        rmSync(marker, { force: true });
      }
    });
  }

  test('debugging one test with a real debugger stops at its breakpoint and reports its result', async function () {
    if (DEBUGGER === '') {
      console.log('SKIPPED: no debugger; set FRACHT_TEST_REAL_DEBUGGERS (see CONTRIBUTING.md)');
      this.skip();
    }
    this.timeout(TIMEOUT);
    await vscode.workspace
      .getConfiguration('fracht')
      .update('debug.debugger', DEBUGGER, vscode.ConfigurationTarget.Global);
    const stops: { session: vscode.DebugSession; threadId: number }[] = [];
    const tracker = vscode.debug.registerDebugAdapterTrackerFactory('*', {
      createDebugAdapterTracker: (session) => ({
        onDidSendMessage: (message: unknown): void => {
          if (field(message, 'type') === 'event' && field(message, 'event') === 'stopped') {
            const threadId = field(field(message, 'body'), 'threadId');
            stops.push({ session, threadId: typeof threadId === 'number' ? threadId : 1 });
          }
        },
      }),
    });
    const { test: testOf } = nodes('new17');
    const breakpoint = new vscode.SourceBreakpoint(
      new vscode.Location(
        vscode.Uri.file(path.join(root(), 'new17', 'tests', 'sample_test.cpp')),
        new vscode.Position(45, 0),
      ),
    );
    vscode.debug.addBreakpoints([breakpoint]);
    try {
      const running = tests.run([testId(testOf('Small/Parity', 'IsEven/1'))], 'debug');
      const stop = await waitFor('the stop at the breakpoint', () => stops[0], TIMEOUT);
      const trace: unknown = await stop.session.customRequest('stackTrace', { threadId: stop.threadId, levels: 1 });
      console.log(`${DEBUGGER}: stopped; ${JSON.stringify(trace).slice(0, 300)}`);
      let continued = 0;
      const record = await waitFor(
        'the end of the debug run',
        async () => {
          for (const next of stops.slice(continued)) {
            await next.session.customRequest('continue', { threadId: next.threadId });
            continued++;
          }
          const last = tests.runs().at(-1);
          return last?.ended === true ? last : undefined;
        },
        120_000,
      );
      await running.done;
      show(`debug with ${DEBUGGER}`, record);
      assert.equal(state(record, testOf('Small/Parity', 'IsEven/1')), 'failed');
    } finally {
      vscode.debug.removeBreakpoints([breakpoint]);
      tracker.dispose();
    }
  });
});
