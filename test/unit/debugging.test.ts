import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import {
  chooseDebugger,
  DEBUGGERS,
  DEBUGGER_SEARCH,
  debugConfiguration,
  runEnvironmentFields,
  needsGdbMessage,
  noDebuggerMessage,
  readDebuggerSetting,
  readFrachtLaunch,
  type Debugger,
} from '../../src/core/debugging';

const ALL = new Set<Debugger>(['codelldb', 'cpptools', 'lldb-dap']);

describe('chooseDebugger', () => {
  test('auto takes CodeLLDB first on macOS', () => {
    assert.deepEqual(chooseDebugger('auto', ALL, 'darwin', true), { kind: 'chosen', debugger: 'codelldb' });
    assert.deepEqual(chooseDebugger('auto', ALL, 'darwin', false), { kind: 'chosen', debugger: 'codelldb' });
  });

  test('on Linux, auto takes C/C++ with gdb, then LLDB DAP, then CodeLLDB', () => {
    assert.deepEqual(chooseDebugger('auto', ALL, 'linux', true), { kind: 'chosen', debugger: 'cpptools' });
    assert.deepEqual(chooseDebugger('auto', ALL, 'linux', false), { kind: 'chosen', debugger: 'lldb-dap' });
    const lldbs = new Set<Debugger>(['codelldb', 'lldb-dap']);
    assert.deepEqual(chooseDebugger('auto', lldbs, 'linux', true), { kind: 'chosen', debugger: 'lldb-dap' });
    const withCodelldb = new Set<Debugger>(['codelldb', 'cpptools']);
    assert.deepEqual(chooseDebugger('auto', withCodelldb, 'linux', true), { kind: 'chosen', debugger: 'cpptools' });
    assert.deepEqual(chooseDebugger('auto', withCodelldb, 'linux', false), { kind: 'chosen', debugger: 'codelldb' });
    assert.deepEqual(chooseDebugger('codelldb', ALL, 'linux', true), { kind: 'chosen', debugger: 'codelldb' });
  });

  test('on macOS, lldb-dap before C/C++, which cannot give the program a terminal there', () => {
    const both = new Set<Debugger>(['cpptools', 'lldb-dap']);
    assert.deepEqual(chooseDebugger('auto', both, 'darwin', false), { kind: 'chosen', debugger: 'lldb-dap' });
  });

  test('on Linux, C/C++ before lldb-dap, but only with gdb', () => {
    const both = new Set<Debugger>(['cpptools', 'lldb-dap']);
    assert.deepEqual(chooseDebugger('auto', both, 'linux', true), { kind: 'chosen', debugger: 'cpptools' });
    assert.deepEqual(chooseDebugger('auto', both, 'linux', false), { kind: 'chosen', debugger: 'lldb-dap' });
  });

  test('on Linux, C/C++ alone without gdb cannot debug, chosen or not', () => {
    const cpptools = new Set<Debugger>(['cpptools']);
    assert.deepEqual(chooseDebugger('auto', cpptools, 'linux', false), { kind: 'needs-gdb' });
    assert.deepEqual(chooseDebugger('cpptools', ALL, 'linux', false), { kind: 'needs-gdb' });
    assert.deepEqual(chooseDebugger('cpptools', ALL, 'darwin', false), { kind: 'chosen', debugger: 'cpptools' });
    assert.match(
      needsGdbMessage(),
      /C\/C\+\+ \(ms-vscode\.cpptools\) debugs with gdb on Linux, and no program named gdb is in PATH\./,
    );
  });

  test('none installed', () => {
    assert.deepEqual(chooseDebugger('auto', new Set(), 'linux', true), { kind: 'none-installed' });
  });

  test('the setting names one', () => {
    assert.deepEqual(chooseDebugger('lldb-dap', ALL, 'darwin', true), { kind: 'chosen', debugger: 'lldb-dap' });
    assert.deepEqual(chooseDebugger('cpptools', new Set<Debugger>(['codelldb']), 'linux', true), {
      kind: 'not-installed',
      wanted: 'cpptools',
    });
  });

  test('a setting that is not known counts as auto', () => {
    assert.equal(readDebuggerSetting('gdb'), 'auto');
    assert.equal(readDebuggerSetting(undefined), 'auto');
    assert.equal(readDebuggerSetting('cpptools'), 'cpptools');
  });
});

describe('runEnvironmentFields', () => {
  test("the configuration's value wins over fracht's, the rest of both stays", () => {
    assert.deepEqual(
      runEnvironmentFields({ type: 'lldb', env: { B: 'user', C: 'user' } }, { A: 'fracht', B: 'fracht' }),
      { env: { A: 'fracht', B: 'user', C: 'user' } },
    );
  });

  test('a value of the configuration that is empty still wins', () => {
    assert.deepEqual(runEnvironmentFields({ type: 'lldb-dap', env: { A: '' } }, { A: 'fracht' }), {
      env: { A: '' },
    });
  });

  test("fracht's values are kept as they are, with text that VS Code would substitute", () => {
    const value = '${env:HOME}:${command:x}:${workspaceFolder}';
    assert.deepEqual(runEnvironmentFields({ type: 'lldb' }, { A: value }), { env: { A: value } });
    assert.deepEqual(runEnvironmentFields({ type: 'cppdbg', environment: [] }, { A: value }), {
      environment: [{ name: 'A', value }],
    });
  });

  test('without fracht variables nothing is added', () => {
    assert.deepEqual(runEnvironmentFields({ type: 'lldb', env: { A: '1' } }, {}), {});
  });

  test('a configuration without env gets fracht variables only', () => {
    assert.deepEqual(runEnvironmentFields({ type: 'lldb' }, { A: '1' }), { env: { A: '1' } });
  });

  test('C/C++ takes a list of names and values, and its own entry of a name wins', () => {
    assert.deepEqual(
      runEnvironmentFields(
        { type: 'cppdbg', environment: [{ name: 'B', value: 'user' }] },
        { A: 'fracht', B: 'fracht' },
      ),
      {
        environment: [
          { name: 'A', value: 'fracht' },
          { name: 'B', value: 'user' },
        ],
      },
    );
  });

  test('values of a debugger configuration that are not what is expected are left alone', () => {
    assert.deepEqual(runEnvironmentFields({ type: 'lldb', env: 'nonsense' }, { A: '1' }), { env: { A: '1' } });
    assert.deepEqual(runEnvironmentFields({ type: 'cppdbg', environment: 'nonsense' }, { A: '1' }), {
      environment: [{ name: 'A', value: '1' }],
    });
  });
});

describe('debugConfiguration', () => {
  const launch = {
    name: 'Debug hello',
    program: '/home/you/hello/build/dev/bin/hello',
    args: ['--name', 'two words'],
    cwd: '/home/you/hello',
    env: { GREETING: 'hi' },
  };
  const common = {
    request: 'launch',
    name: 'Debug hello',
    program: '/home/you/hello/build/dev/bin/hello',
    args: ['--name', 'two words'],
    cwd: '/home/you/hello',
  };

  for (const platform of ['darwin', 'linux'] as const) {
    test(`CodeLLDB on ${platform}: the integrated terminal`, () => {
      assert.deepEqual(debugConfiguration(launch, 'codelldb', platform), {
        ...common,
        type: 'lldb',
        env: { GREETING: 'hi' },
        terminal: 'integrated',
      });
    });

    test(`lldb-dap on ${platform}: the integrated terminal, also for lldb-dap before 21`, () => {
      assert.deepEqual(debugConfiguration(launch, 'lldb-dap', platform), {
        ...common,
        type: 'lldb-dap',
        env: { GREETING: 'hi' },
        console: 'integratedTerminal',
        runInTerminal: true,
      });
    });
  }

  test('C/C++ on macOS: lldb, the output in the Debug Console', () => {
    assert.deepEqual(debugConfiguration(launch, 'cpptools', 'darwin'), {
      ...common,
      type: 'cppdbg',
      environment: [{ name: 'GREETING', value: 'hi' }],
      MIMode: 'lldb',
      externalConsole: false,
    });
  });

  test('C/C++ on Linux: gdb with pretty printing, the integrated terminal', () => {
    assert.deepEqual(debugConfiguration(launch, 'cpptools', 'linux'), {
      ...common,
      type: 'cppdbg',
      environment: [{ name: 'GREETING', value: 'hi' }],
      MIMode: 'gdb',
      externalConsole: false,
      setupCommands: [
        { description: 'Enable pretty-printing for gdb', text: '-enable-pretty-printing', ignoreFailures: true },
      ],
    });
  });
});

describe('readFrachtLaunch', () => {
  test('a full configuration', () => {
    assert.deepEqual(
      readFrachtLaunch({
        type: 'fracht',
        request: 'launch',
        name: 'Debug zip',
        program: 'zip',
        test: true,
        args: ['a'],
        cwd: '${workspaceFolder}',
        env: { A: '1' },
        profile: 'release',
        target: ' x86_64-linux-musl ',
        package: 'libs/zip',
      }),
      {
        ok: true,
        launch: {
          name: 'Debug zip',
          program: 'zip',
          test: true,
          ask: false,
          args: ['a'],
          cwd: '${workspaceFolder}',
          env: { A: '1' },
          profile: 'release',
          target: 'x86_64-linux-musl',
          package: 'libs/zip',
        },
      },
    );
  });

  test('an empty one, as F5 gives without launch.json', () => {
    assert.deepEqual(readFrachtLaunch({}), { ok: true, launch: { test: false, ask: false, env: {} } });
    assert.deepEqual(readFrachtLaunch({ ask: true }), { ok: true, launch: { test: false, ask: true, env: {} } });
  });

  for (const [field, value, problem] of [
    ['program', 3, '`program` is 3, not a string'],
    ['test', 'yes', '`test` is "yes", not true or false'],
    ['args', 'a b', '`args` is "a b", not a list of strings'],
    ['env', { A: 1 }, '`env` is {"A":1}, not an object of strings'],
    ['env', ['A=1'], '`env` is ["A=1"], not an object of strings'],
    ['profile', 'fast', '`profile` is "fast", not "dev" or "release"'],
    ['target', 'a b', '`target` is "a b", not a target triple'],
  ] as const) {
    test(`names a wrong ${field}`, () => {
      assert.deepEqual(readFrachtLaunch({ [field]: value }), { ok: false, problem });
    });
  }
});

test('the message without a debugger names all three, and the search finds them', () => {
  assert.match(noDebuggerMessage(), /CodeLLDB \(vadimcn\.vscode-lldb\), C\/C\+\+ \(ms-vscode\.cpptools\) or LLDB DAP/);
  assert.equal(DEBUGGER_SEARCH, '@id:vadimcn.vscode-lldb @id:ms-vscode.cpptools @id:llvm-vs-code-extensions.lldb-dap');
});

test('the setting in package.json offers auto and the known debuggers', () => {
  const text = readFileSync(path.join(__dirname, '../../../package.json'), 'utf8');
  const setting = /"fracht\.debug\.debugger": \{[^}]*?"enum": (\[[^\]]*\])/s.exec(text)?.[1];
  assert.deepEqual(JSON.parse(setting ?? 'null'), ['auto', ...DEBUGGERS]);
});
