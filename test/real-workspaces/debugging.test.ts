import * as assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { testId } from '../../src/core/testNodes';
import { frachtApi, openFixture, root, waitFor, waitForSnapshot } from '../integration/helpers';

// Runs only with FRACHT_TEST_WORKSPACES_FRACHT and FRACHT_TEST_REAL_DEBUGGERS: a real fracht 0.6.0
// or newer, and a real debugger extension in the extensions directory of the run (see CONTRIBUTING.md).
const DEBUGGER = process.env.FRACHT_TEST_DEBUGGER ?? '';
const TIMEOUT = 240_000;
const dir = (...parts: string[]): string => path.join(root(), ...parts);

interface Stop {
  readonly session: vscode.DebugSession;
  readonly threadId: number;
}

const stops: Stop[] = [];
const ended = new Set<vscode.DebugSession>();
const launchArguments: unknown[] = [];

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? new Map<string, unknown>(Object.entries(value)).get(key)
    : undefined;
}

function list(value: unknown, key: string): unknown[] {
  const found = field(value, key);
  return Array.isArray(found) ? found : [];
}

async function variables(stop: Stop): Promise<Map<string, string>> {
  const trace: unknown = await stop.session.customRequest('stackTrace', { threadId: stop.threadId, levels: 1 });
  const frame = list(trace, 'stackFrames')[0];
  const scopes: unknown = await stop.session.customRequest('scopes', { frameId: field(frame, 'id') });
  const found = new Map<string, string>();
  for (const scope of list(scopes, 'scopes')) {
    const result: unknown = await stop.session.customRequest('variables', {
      variablesReference: field(scope, 'variablesReference'),
    });
    for (const variable of list(result, 'variables')) {
      found.set(String(field(variable, 'name')), String(field(variable, 'value')));
    }
  }
  return found;
}

async function startedSession(start: () => Thenable<unknown>): Promise<vscode.DebugSession> {
  let session: vscode.DebugSession | undefined;
  const listener = vscode.debug.onDidStartDebugSession((started) => (session ??= started));
  try {
    assert.equal(await start(), true);
    return await waitFor('the debug session', () => session);
  } finally {
    listener.dispose();
  }
}

// A line can have several places in the program, and each one stops.
async function runToEnd(from: number, session: vscode.DebugSession): Promise<void> {
  let continued = from;
  await waitFor(
    'the end of the session',
    async () => {
      for (const next of stops.slice(continued)) {
        await next.session.customRequest('continue', { threadId: next.threadId });
        continued++;
      }
      return ended.has(session) || undefined;
    },
    120_000,
  );
}

function lineOf(file: string, text: string): number {
  const index = readFileSync(file, 'utf8')
    .split('\n')
    .findIndex((line) => line.includes(text));
  assert.notEqual(index, -1, `${file} has no line with ${text}`);
  return index + 1;
}

async function withBreakpoint<T>(
  file: string,
  line: number,
  start: () => Thenable<unknown>,
  inspect: (stop: Stop) => Promise<T>,
): Promise<T> {
  const breakpoint = new vscode.SourceBreakpoint(
    new vscode.Location(vscode.Uri.file(file), new vscode.Position(line - 1, 0)),
  );
  vscode.debug.addBreakpoints([breakpoint]);
  try {
    const before = stops.length;
    const session = await startedSession(start);
    const stop = await waitFor(
      'the stop at the breakpoint',
      () => {
        if (stops[before] === undefined && ended.has(session)) {
          throw new Error('the session ended without a stop');
        }
        return stops[before];
      },
      TIMEOUT,
    );
    const value = await inspect(stop);
    await runToEnd(before, stop.session);
    return value;
  } finally {
    vscode.debug.removeBreakpoints([breakpoint]);
    await vscode.debug.stopDebugging();
  }
}

suite(`debugging in a workspace with a real ${DEBUGGER}`, () => {
  const mainFile = (): string => dir('app', 'src', 'main.cpp');
  const written = (): string => {
    const file = dir('app', 'shop-env.txt');
    return existsSync(file) ? readFileSync(file, 'utf8').trim() : '(no file)';
  };

  suiteSetup(async () => {
    await vscode.workspace
      .getConfiguration('fracht')
      .update('debug.debugger', DEBUGGER, vscode.ConfigurationTarget.Global);
    vscode.debug.registerDebugAdapterTrackerFactory('*', {
      createDebugAdapterTracker: (session) => ({
        onWillReceiveMessage: (message: unknown): void => {
          if (field(message, 'command') === 'launch') {
            launchArguments.push(field(message, 'arguments'));
          }
        },
        onDidSendMessage: (message: unknown): void => {
          if (field(message, 'type') === 'event' && field(message, 'event') === 'stopped') {
            const threadId = field(field(message, 'body'), 'threadId');
            stops.push({ session, threadId: typeof threadId === 'number' ? threadId : 1 });
          }
        },
      }),
    });
    vscode.debug.onDidTerminateDebugSession((session) => ended.add(session));
    await waitForSnapshot(
      await frachtApi(),
      'members known',
      (s) => s.fracht?.kind === 'ready' && s.workspaces.length > 0,
      60_000,
    );
  });

  test('debugs the program of the member of the active editor, with the run environment of fracht', async function () {
    this.timeout(TIMEOUT);
    rmSync(dir('app', 'shop-env.txt'), { force: true });
    await openFixture(path.join('app', 'src', 'main.cpp'));
    const before = launchArguments.length;
    const found = await withBreakpoint(
      mainFile(),
      lineOf(mainFile(), 'int answer'),
      () => vscode.commands.executeCommand('fracht.debug', 'app', false),
      variables,
    );
    assert.match(found.get('data') ?? '', /from-app/);
    assert.match(found.get('only') ?? '', /core-value/);
    const start = launchArguments[before];
    assert.deepEqual(field(start, 'env') ?? field(start, 'environment'), {
      CORE_ONLY: 'core-value',
      SHOP_DATA: 'from-app',
    });
    assert.equal(written(), 'Hello from app! | Hello from core! | SHOP_DATA=from-app CORE_ONLY=core-value');
  });

  test('a variable in the env of a fracht configuration wins, and the others of fracht are kept', async function () {
    this.timeout(TIMEOUT);
    rmSync(dir('app', 'shop-env.txt'), { force: true });
    const found = await withBreakpoint(
      mainFile(),
      lineOf(mainFile(), 'int answer'),
      () =>
        vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
          type: 'fracht',
          request: 'launch',
          name: 'App with its own env',
          program: 'app',
          package: 'app',
          env: { SHOP_DATA: 'from-launch-json', EXTRA: 'x' },
        }),
      variables,
    );
    assert.match(found.get('data') ?? '', /from-launch-json/);
    assert.equal(written(), 'Hello from app! | Hello from core! | SHOP_DATA=from-launch-json CORE_ONLY=core-value');
  });

  test('starts the program of a library member with the environment of that member', async function () {
    this.timeout(TIMEOUT);
    const before = launchArguments.length;
    const session = await startedSession(() =>
      vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: 'fracht',
        request: 'launch',
        name: 'tool',
        program: 'tool',
        package: 'libs/core',
      }),
    );
    await waitFor('the end of the session', () => ended.has(session) || undefined, 120_000);
    assert.ok(JSON.stringify(launchArguments[before]).includes('from-core'));
  });

  for (const [name, directory] of [
    ['app', dir('app')],
    ['core', dir('libs', 'core')],
  ] as const) {
    test(`debugs a test of ${name} from the Testing view`, async function () {
      this.timeout(TIMEOUT);
      const tests = (await frachtApi()).tests();
      await tests.refresh();
      const id = testId({ kind: 'case', directory, program: name, suite: 'Env', name: 'ShopDataIsSet' });
      await waitFor(
        'the test is listed',
        async () => {
          await tests.resolve(testId({ kind: 'program', directory, program: name }));
          return JSON.stringify(tests.tree()).includes('ShopDataIsSet') || undefined;
        },
        120_000,
      );
      const file = path.join(directory, 'tests', `${name}_test.cpp`);
      const breakpoint = new vscode.SourceBreakpoint(
        new vscode.Location(
          vscode.Uri.file(file),
          new vscode.Position(lineOf(file, 'EXPECT_EQ(std::string("from') - 1, 0),
        ),
      );
      vscode.debug.addBreakpoints([breakpoint]);
      try {
        const before = stops.length;
        const running = tests.run([id], 'debug');
        const stop = await waitFor('the stop in the test', () => stops[before], TIMEOUT);
        const found = await variables(stop);
        assert.match(found.get('data') ?? '', new RegExp(`from-${name}`));
        await runToEnd(before, stop.session);
        const record = await running.done;
        const result = record.events.find(
          (event) => event.id === id && event.state !== 'enqueued' && event.state !== 'started',
        );
        assert.equal(result?.state, 'passed', JSON.stringify(record.events));
      } finally {
        vscode.debug.removeBreakpoints([breakpoint]);
        await vscode.debug.stopDebugging();
      }
    });
  }
});
