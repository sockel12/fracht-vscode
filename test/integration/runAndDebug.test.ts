import * as assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  calls,
  frachtApi,
  openFixture,
  root,
  sleep,
  variablesOf,
  withGdb,
  waitFor,
  waitForCall,
  waitForSnapshot,
  WITH_REAL_FRACHT,
} from './helpers';

const DEBUGGERS = process.env.FRACHT_TEST_DEBUGGERS ?? '';
const SESSIONS = process.env.FRACHT_TEST_DEBUG_SESSIONS ?? '';

// The configurations the stand-in debuggers were started with.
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

// Without VS Code's own keys, which start with `__`.
async function nextSession(before: number): Promise<Record<string, unknown>> {
  const session = await waitFor('a debug session of the stand-in', () => sessions()[before]);
  return Object.fromEntries(Object.entries(session).filter(([key]) => !key.startsWith('__')));
}

async function setDebugger(value: string | undefined): Promise<void> {
  await vscode.workspace.getConfiguration('fracht').update('debug.debugger', value, vscode.ConfigurationTarget.Global);
}

function messagesSince(before: number): Promise<string[]> {
  return frachtApi().then((api) => api.snapshot().messages.slice(before));
}

async function ready(): Promise<number> {
  const api = await frachtApi();
  await waitForSnapshot(
    api,
    'fracht found and packages known',
    (s) => s.fracht?.kind === 'ready' && s.packages.length > 1,
  );
  return api.snapshot().messages.length;
}

const program = (name: string): string => path.join(root(), 'build', 'dev', 'bin', name);
const platform = process.platform === 'darwin' ? 'lldb' : 'gdb';

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? Object.entries(value).find(([name]) => name === key)?.[1]
    : undefined;
}

function debuggerLanguages(packageJson: unknown): unknown[] {
  const debuggers = field(field(packageJson, 'contributes'), 'debuggers');
  const languages = field(Array.isArray(debuggers) ? debuggers[0] : undefined, 'languages');
  return Array.isArray(languages) ? languages : [];
}

suite('run', () => {
  suiteSetup(async function () {
    if (WITH_REAL_FRACHT) {
      this.skip();
    }
    await ready();
  });

  test('builds with JSON messages, then runs the program with fracht run', async () => {
    await openFixture('src/main.cpp');
    const before = calls().length;
    assert.equal(await vscode.commands.executeCommand('fracht.run', 'hello'), 0);
    assert.deepEqual(
      calls()
        .slice(before)
        .filter((c) => c.args[0] !== 'metadata'),
      [
        { args: ['build', '--message-format', 'json'], cwd: root() },
        { args: ['run', '--bin', 'hello'], cwd: root() },
      ],
    );
  });

  test('remembers the arguments per program', async () => {
    await openFixture('src/main.cpp');
    let before = calls().length;
    await vscode.commands.executeCommand('fracht.runWithArguments', 'tool', `a "b c" 'd'`);
    const expected = ['run', '--bin', 'tool', '--', 'a', 'b c', 'd'];
    assert.deepEqual((await waitForCall('fracht run', (c) => c.args[0] === 'run', before)).args, expected);
    before = calls().length;
    await vscode.commands.executeCommand('fracht.run', 'tool');
    assert.deepEqual((await waitForCall('fracht run again', (c) => c.args[0] === 'run', before)).args, expected);
    before = calls().length;
    await vscode.commands.executeCommand('fracht.run', 'hello');
    assert.deepEqual((await waitForCall('the other one', (c) => c.args[0] === 'run', before)).args, [
      'run',
      '--bin',
      'hello',
    ]);
  });

  test('a library has no program to run, in the words of fracht', async () => {
    const messages = await ready();
    await openFixture('libs/zip/src/zip.cpp');
    const before = calls().length;
    assert.equal(await vscode.commands.executeCommand('fracht.run'), undefined);
    assert.deepEqual(await messagesSince(messages), [
      'package `zip` has no program to run: add src/main.cpp or src/bin/<name>.cpp to get one; Fracht.toml needs no change.',
    ]);
    assert.deepEqual(
      calls()
        .slice(before)
        .map((c) => c.args[0])
        .filter((command) => command !== 'compdb'),
      ['metadata'],
    );
  });

  test('with a target, fracht run gets it too', async () => {
    await openFixture('src/main.cpp');
    await vscode.commands.executeCommand('fracht.selectTarget', 'aarch64-linux-gnu');
    try {
      const before = calls().length;
      await vscode.commands.executeCommand('fracht.run', 'hello');
      assert.deepEqual((await waitForCall('fracht run', (c) => c.args[0] === 'run', before)).args, [
        'run',
        '--target',
        'aarch64-linux-gnu',
        '--bin',
        'hello',
      ]);
    } finally {
      await vscode.commands.executeCommand('fracht.selectTarget', null);
    }
  });

  test('a run task in tasks.json runs fracht run with its arguments', async () => {
    const task = await waitFor('the run task of tasks.json', async () =>
      (await vscode.tasks.fetchTasks({ type: 'fracht' })).find((candidate) => candidate.name === 'run tool'),
    );
    const before = calls().length;
    await vscode.tasks.executeTask(task);
    assert.deepEqual(await waitForCall('fracht run', (c) => c.args[0] === 'run', before), {
      args: ['run', '--bin', 'tool', '--', 'x'],
      cwd: root(),
    });
  });
});

suite('debug', () => {
  suiteSetup(async function () {
    if (WITH_REAL_FRACHT || DEBUGGERS !== 'stand-ins') {
      this.skip();
    }
    await ready();
  });

  teardown(async () => {
    await setDebugger(undefined);
    rmSync(path.join(root(), 'fake-fracht.json'), { force: true });
  });

  test('builds the program and debugs it with the first debugger installed', async () => {
    await openFixture('src/main.cpp');
    const before = sessions().length;
    const callsBefore = calls().length;
    assert.equal(await withGdb(true, () => vscode.commands.executeCommand('fracht.debug', 'hello')), true);
    const common = { request: 'launch', name: 'Debug hello', program: program('hello'), args: [], cwd: root() };
    assert.deepEqual(
      await nextSession(before),
      process.platform === 'darwin'
        ? { ...common, type: 'lldb', env: {}, terminal: 'integrated' }
        : {
            ...common,
            type: 'cppdbg',
            environment: [],
            MIMode: 'gdb',
            externalConsole: false,
            setupCommands: [
              { description: 'Enable pretty-printing for gdb', text: '-enable-pretty-printing', ignoreFailures: true },
            ],
          },
    );
    assert.deepEqual(
      calls()
        .slice(callsBefore)
        .filter((c) => c.args[0] !== 'compdb')
        .map((c) => c.args.join(' ')),
      ['build --message-format json', 'metadata'],
    );
  });

  test('on Linux without gdb, auto takes LLDB DAP before CodeLLDB', async function () {
    if (process.platform === 'darwin') {
      this.skip();
    }
    const before = sessions().length;
    assert.equal(await withGdb(false, () => vscode.commands.executeCommand('fracht.debug', 'hello')), true);
    assert.equal((await nextSession(before)).type, 'lldb-dap');
  });

  test('a test program with C/C++: built with fracht test --no-run', async () => {
    await setDebugger('cpptools');
    const before = sessions().length;
    const callsBefore = calls().length;
    assert.equal(await withGdb(true, () => vscode.commands.executeCommand('fracht.debug', 'hello', true)), true);
    const session = await nextSession(before);
    assert.equal(session.type, 'cppdbg');
    assert.equal(session.program, program('hello-tests'));
    assert.equal(session.MIMode, platform);
    assert.equal(session.externalConsole, false);
    assert.ok(
      calls()
        .slice(callsBefore)
        .some((c) => c.args.join(' ') === 'test --no-run --message-format json --test hello'),
    );
  });

  test('C/C++ on Linux without gdb in PATH says so and builds nothing', async function () {
    if (process.platform === 'darwin') {
      this.skip();
    }
    await setDebugger('cpptools');
    const messages = await ready();
    const before = calls().length;
    assert.equal(await withGdb(false, () => vscode.commands.executeCommand('fracht.debug', 'hello')), false);
    assert.deepEqual(await messagesSince(messages), [
      'C/C++ (ms-vscode.cpptools) debugs with gdb on Linux, and no program named gdb is in PATH. Install gdb, or install CodeLLDB or LLDB DAP and set fracht.debug.debugger to auto.',
    ]);
    assert.ok(
      !calls()
        .slice(before)
        .some((c) => c.args[0] === 'build'),
    );
  });

  test('lldb-dap, with the arguments given to Run with Arguments', async () => {
    await setDebugger('lldb-dap');
    const before = sessions().length;
    assert.equal(await vscode.commands.executeCommand('fracht.debug', 'tool'), true);
    const session = await nextSession(before);
    assert.equal(session.type, 'lldb-dap');
    assert.equal(session.console, 'integratedTerminal');
    assert.equal(session.runInTerminal, true);
    assert.deepEqual(session.args, ['a', 'b c', 'd']);
  });

  test('a configuration of type fracht in launch.json', async () => {
    await setDebugger('codelldb');
    writeFileSync(
      path.join(root(), '.vscode', 'launch.json'),
      JSON.stringify({
        version: '0.2.0',
        configurations: [
          {
            type: 'fracht',
            request: 'launch',
            name: 'tool from launch.json',
            program: 'tool',
            args: ['--x'],
            cwd: '${workspaceFolder}/src',
            env: { GREETING: 'hi' },
          },
        ],
      }),
    );
    try {
      const folder = vscode.workspace.workspaceFolders?.[0];
      const before = sessions().length;
      await waitFor(
        'the configuration of launch.json',
        async () => (await vscode.debug.startDebugging(folder, 'tool from launch.json')) || undefined,
      );
      const session = await nextSession(before);
      assert.equal(session.type, 'lldb');
      assert.equal(session.program, program('tool'));
      assert.equal(session.cwd, path.join(root(), 'src'));
      assert.deepEqual(session.args, ['--x']);
      assert.deepEqual(session.env, { GREETING: 'hi' });
    } finally {
      rmSync(path.join(root(), '.vscode', 'launch.json'), { force: true });
    }
  });

  const f5 = (): Thenable<boolean> =>
    vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
      type: 'fracht',
      request: 'launch',
      name: 'F5',
    });

  async function stop(): Promise<void> {
    await vscode.commands.executeCommand('workbench.action.debug.stop');
  }

  test('F5 starts the program debugged last, without a question, again and again', async () => {
    await openFixture('src/main.cpp');
    await vscode.commands.executeCommand('fracht.debug', 'tool');
    for (let round = 0; round < 2; round++) {
      await stop();
      const before = sessions().length;
      assert.equal(await f5(), true);
      assert.equal((await nextSession(before)).program, program('tool'));
    }
  });

  const metadataCalls = (since: number): number =>
    calls()
      .slice(since)
      .filter((c) => c.args[0] === 'metadata').length;

  test('a start reads the metadata once, F5 and the command alike, and the next start reads it again', async () => {
    await setDebugger('codelldb');
    await openFixture('src/main.cpp');
    let since = calls().length;
    assert.equal(await vscode.commands.executeCommand('fracht.debug', 'tool'), true);
    assert.equal(metadataCalls(since), 1);
    for (const greeting of ['one', 'two']) {
      await stop();
      writeFileSync(
        path.join(root(), 'fake-fracht.json'),
        JSON.stringify({ 'run-environment': { GREETING: greeting } }),
      );
      const sessionsBefore = sessions().length;
      since = calls().length;
      assert.equal(await f5(), true);
      assert.equal(variablesOf(await nextSession(sessionsBefore)).GREETING, greeting);
      assert.equal(metadataCalls(since), 1);
    }
  });

  test('the command asks, the last one first, and its choice is what F5 starts next', async () => {
    await openFixture('src/main.cpp');
    await vscode.commands.executeCommand('fracht.debug', 'tool');
    await stop();
    const before = sessions().length;
    let settled = false;
    const asked = Promise.resolve(vscode.commands.executeCommand('fracht.debug')).then(() => (settled = true));
    await sleep(2000);
    assert.equal(sessions().length, before, 'a question is open, no session started yet');
    assert.equal(settled, false);
    await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await asked;
    const chosen = await nextSession(before);
    assert.notEqual(chosen.program, program('tool'));

    await stop();
    assert.equal(await f5(), true);
    assert.equal((await nextSession(before + 1)).program, chosen.program);
  });

  test('F5 works with Fracht.toml as the active editor, and the debugger is registered for its language', async () => {
    const packageJson: unknown = vscode.extensions.getExtension('sockel12.fracht')?.packageJSON;
    const languages = debuggerLanguages(packageJson);
    assert.ok(languages.includes('fracht-toml'));
    await openFixture('src/main.cpp');
    await vscode.commands.executeCommand('fracht.debug', 'tool');
    await stop();
    await openFixture('Fracht.toml');
    const before = sessions().length;
    assert.equal(await f5(), true);
    assert.equal((await nextSession(before)).program, program('tool'));
  });

  for (const chosen of ['codelldb', 'lldb-dap', 'cpptools']) {
    test(`${chosen} gets the run environment of fracht metadata, and the user's variable wins`, async () => {
      await setDebugger(chosen);
      writeFileSync(
        path.join(root(), 'fake-fracht.json'),
        JSON.stringify({ 'run-environment': { GREETING: 'from fracht', QT_PLUGIN_PATH: '/qt/plugins' } }),
      );
      const before = sessions().length;
      const callsBefore = calls().length;
      const started = await withGdb(true, () =>
        vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
          type: 'fracht',
          request: 'launch',
          name: 'with variables',
          program: 'hello',
          env: { GREETING: 'mine', OTHER: '1' },
        }),
      );
      assert.equal(started, true);
      assert.deepEqual(variablesOf(await nextSession(before)), {
        GREETING: 'mine',
        OTHER: '1',
        QT_PLUGIN_PATH: '/qt/plugins',
      });
      assert.equal(
        calls()
          .slice(callsBefore)
          .filter((c) => c.args[0] === 'metadata').length,
        1,
      );
    });
  }

  for (const chosen of ['codelldb', 'lldb-dap', 'cpptools']) {
    test(`${chosen} gets values of the run environment that contain \${...} as they are, and substitutes the user's own`, async () => {
      await setDebugger(chosen);
      const literal = '${env:HOME}:${command:fracht.test.nothing}:${config:editor.fontSize}';
      writeFileSync(
        path.join(root(), 'fake-fracht.json'),
        JSON.stringify({ 'run-environment': { FROM_DEPENDENCY: literal, SHARED: literal } }),
      );
      const before = sessions().length;
      const started = await withGdb(true, () =>
        vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
          type: 'fracht',
          request: 'launch',
          name: 'with placeholders',
          program: 'hello',
          env: { MINE: '${workspaceFolder}/x', SHARED: 'mine:${workspaceFolder}' },
        }),
      );
      assert.equal(started, true);
      const seen = variablesOf(await nextSession(before));
      assert.equal(seen.FROM_DEPENDENCY, literal);
      assert.equal(seen.MINE, `${root()}/x`);
      assert.equal(seen.SHARED, `mine:${root()}`);
    });
  }

  test('metadata without run-environment changes nothing', async () => {
    await setDebugger('codelldb');
    const before = sessions().length;
    assert.equal(await vscode.commands.executeCommand('fracht.debug', 'hello'), true);
    assert.deepEqual(variablesOf(await nextSession(before)), {});
  });

  test('an empty run-environment changes nothing', async () => {
    await setDebugger('codelldb');
    writeFileSync(path.join(root(), 'fake-fracht.json'), JSON.stringify({ 'run-environment': {} }));
    const before = sessions().length;
    assert.equal(await vscode.commands.executeCommand('fracht.debug', 'hello'), true);
    assert.deepEqual(variablesOf(await nextSession(before)), {});
  });

  test('a failed build starts no debugger', async () => {
    const messages = await ready();
    writeFileSync(path.join(root(), 'fake-fracht.json'), JSON.stringify({ build: ['template-error'] }));
    const before = sessions().length;
    assert.equal(await vscode.commands.executeCommand('fracht.debug', 'hello'), false);
    assert.deepEqual(await messagesSince(messages), [
      'fracht build failed, so the debugger was not started. The errors are in the Problems view and the terminal.',
    ]);
    assert.equal(sessions().length, before);
  });

  const startTest = (program: string): Thenable<boolean> =>
    vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
      type: 'fracht',
      request: 'launch',
      name: 'a test',
      program,
      test: true,
    });

  test('a test program the package does not have is named with the ones it has, after one build and one read', async () => {
    const messages = await ready();
    const since = calls().length;
    assert.equal(await startTest('nope'), false);
    assert.deepEqual(await messagesSince(messages), [
      'package `hello` has no test program `nope`; its test programs: hello.',
    ]);
    assert.deepEqual(
      calls()
        .slice(since)
        .filter((c) => c.args[0] !== 'compdb')
        .map((c) => c.args.join(' ')),
      ['test --no-run --message-format json --test nope', 'metadata'],
    );
  });

  test('a test program that exists but does not build says the build failed', async () => {
    const messages = await ready();
    writeFileSync(path.join(root(), 'fake-fracht.json'), JSON.stringify({ test: ['template-error'] }));
    assert.equal(await startTest('hello'), false);
    assert.deepEqual(await messagesSince(messages), [
      'fracht test --no-run failed, so the debugger was not started. The errors are in the Problems view and the terminal.',
    ]);
  });

  test('a program for another target is not debugged', async () => {
    const messages = await ready();
    await openFixture('src/main.cpp');
    await vscode.commands.executeCommand('fracht.selectTarget', 'aarch64-linux-gnu');
    try {
      const before = calls().length;
      assert.equal(await vscode.commands.executeCommand('fracht.debug', 'hello'), false);
      assert.match(
        (await messagesSince(messages)).join('\n'),
        /does not debug a program built for the target aarch64-linux-gnu/,
      );
      assert.deepEqual(calls().slice(before), []);
    } finally {
      await vscode.commands.executeCommand('fracht.selectTarget', null);
    }
  });

  test('a wrong field in launch.json is named', async () => {
    const messages = await ready();
    assert.equal(
      await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: 'fracht',
        request: 'launch',
        name: 'wrong',
        args: 'one two',
      }),
      false,
    );
    assert.deepEqual(await messagesSince(messages), [
      'The debug configuration "wrong" of type fracht cannot be used: `args` is "one two", not a list of strings.',
    ]);
  });
});

suite('debug without a debugger', () => {
  suiteSetup(async function () {
    if (WITH_REAL_FRACHT || DEBUGGERS !== 'none') {
      this.skip();
    }
    await ready();
  });

  test('names the three debuggers and builds nothing', async () => {
    const messages = await ready();
    await openFixture('src/main.cpp');
    const before = calls().length;
    assert.equal(await vscode.commands.executeCommand('fracht.debug', 'hello'), false);
    assert.deepEqual(await messagesSince(messages), [
      'No debugger for C++ is installed. fracht debugs with the extension CodeLLDB (vadimcn.vscode-lldb), C/C++ (ms-vscode.cpptools) or LLDB DAP (llvm-vs-code-extensions.lldb-dap); install one of them and start again.',
    ]);
    assert.deepEqual(
      calls()
        .slice(before)
        .map((c) => c.args[0])
        .filter((command) => command !== 'compdb'),
      [],
    );
  });
});
