import * as assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { frachtApi, root, waitFor, waitForSnapshot } from '../integration/helpers';

// Runs only with FRACHT_TEST_FRACHT and FRACHT_TEST_REAL_DEBUGGERS: a real fracht, and a real
// debugger extension in the extensions directory of the run (see CONTRIBUTING.md).
const DEBUGGER = process.env.FRACHT_TEST_DEBUGGER ?? '';
const TIMEOUT = 300_000;
// One line per test, for a summary of runs with several debuggers.
const RESULTS = process.env.FRACHT_TEST_RESULTS;
// CodeLLDB 1.12.3 (its LLDB 22) crashes when it lists the variables of a googletest test built with
// GCC, the compiler on Linux here. The day it no longer does, the test fails, so that the order of
// `auto` on Linux and the readme are looked at again.
const CODELLDB_CRASHES = DEBUGGER === 'codelldb' && process.platform === 'linux';

interface Stop {
  readonly session: vscode.DebugSession;
  readonly threadId: number;
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? new Map<string, unknown>(Object.entries(value)).get(key)
    : undefined;
}

function list(value: unknown, key: string): unknown[] {
  const found = field(value, key);
  return Array.isArray(found) ? found : [];
}

const stops: Stop[] = [];
const ended = new Set<vscode.DebugSession>();
const terminalProcesses = new Map<vscode.DebugSession, unknown>();
const programOutput = new Map<vscode.DebugSession, string>();
let observed = '';

function observe(text: string): void {
  observed = text;
  console.log(`${DEBUGGER}: ${text}`);
}

// A debug adapter that crashes can leave its requests unanswered and its session open.
async function request(session: vscode.DebugSession, command: string, args: unknown): Promise<unknown> {
  let answered = false;
  const answer = Promise.resolve(session.customRequest(command, args)).finally(() => (answered = true));
  const silence = waitFor(`the answer of ${DEBUGGER} to ${command}`, () => answered || undefined, 60_000);
  return Promise.race<unknown>([answer, silence.then(() => answer)]);
}

async function variable(stop: Stop, name: string): Promise<string> {
  const trace = await request(stop.session, 'stackTrace', { threadId: stop.threadId, levels: 1 });
  const frame = list(trace, 'stackFrames')[0];
  const scopes = await request(stop.session, 'scopes', { frameId: field(frame, 'id') });
  for (const scope of list(scopes, 'scopes')) {
    const variables = await request(stop.session, 'variables', {
      variablesReference: field(scope, 'variablesReference'),
    });
    const found = list(variables, 'variables').find((candidate) => field(candidate, 'name') === name);
    if (found !== undefined) {
      observe(
        `stopped in ${String(field(frame, 'name'))} line ${String(field(frame, 'line'))}; ${name} = ${String(field(found, 'value'))}`,
      );
      return String(field(found, 'value'));
    }
  }
  throw new Error(`no variable ${name} in the frame ${JSON.stringify(frame)}`);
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

async function debugToBreakpoint(file: string, line: number, test: boolean, name: string): Promise<string> {
  const breakpoint = new vscode.SourceBreakpoint(
    new vscode.Location(vscode.Uri.file(path.join(root(), file)), new vscode.Position(line - 1, 0)),
  );
  vscode.debug.addBreakpoints([breakpoint]);
  try {
    const before = stops.length;
    const session = await startedSession(() => vscode.commands.executeCommand('fracht.debug', 'hello', test));
    const stop = await waitFor(
      'the stop at the breakpoint',
      () => {
        if (stops[before] === undefined && ended.has(session)) {
          throw new Error('the session ended without stopping at the breakpoint');
        }
        return stops[before];
      },
      TIMEOUT,
    );
    const value = await variable(stop, name);
    // A line can have several places in the program, such as a macro of googletest, and each one stops.
    let continued = before;
    await waitFor(
      'the end of the session',
      async () => {
        for (const next of stops.slice(continued)) {
          await request(next.session, 'continue', { threadId: next.threadId });
          continued++;
        }
        return ended.has(stop.session) || undefined;
      },
      60_000,
    );
    return value;
  } finally {
    vscode.debug.removeBreakpoints([breakpoint]);
    await vscode.debug.stopDebugging();
  }
}

suite(`debugging with a real ${DEBUGGER}`, () => {
  suiteSetup(async () => {
    await vscode.workspace
      .getConfiguration('fracht')
      .update('debug.debugger', DEBUGGER, vscode.ConfigurationTarget.Global);
    vscode.debug.registerDebugAdapterTrackerFactory('*', {
      createDebugAdapterTracker: (session) => ({
        // VS Code may reuse the terminal of an earlier session; its answer names the shell.
        onWillReceiveMessage: (message: unknown): void => {
          if (field(message, 'type') === 'response' && field(message, 'command') === 'runInTerminal') {
            terminalProcesses.set(session, field(field(message, 'body'), 'shellProcessId'));
          }
        },
        onDidSendMessage: (message: unknown): void => {
          const body = field(message, 'body');
          if (field(message, 'type') === 'event' && field(message, 'event') === 'stopped') {
            const threadId = field(body, 'threadId');
            stops.push({ session, threadId: typeof threadId === 'number' ? threadId : 1 });
          }
          if (field(message, 'type') === 'event' && field(message, 'event') === 'output') {
            programOutput.set(session, (programOutput.get(session) ?? '') + String(field(body, 'output')));
          }
        },
      }),
    });
    vscode.debug.onDidTerminateDebugSession((session) => ended.add(session));
    await waitForSnapshot(
      await frachtApi(),
      'fracht found',
      (s) => s.fracht?.kind === 'ready' && s.packages.length > 0,
    );
    writeFileSync(
      path.join(root(), 'src', 'main.cpp'),
      [
        '#include "hello/hello.hpp"',
        '',
        '#include <fstream>',
        '#include <iostream>',
        '#include <string>',
        '',
        'int main(int argc, char** argv) {',
        '    int answer = 42;',
        "    std::cout << hello::greeting() << ' ' << answer << '\\n';",
        '    if (argc > 1 && std::string(argv[1]) == "--read") {',
        '        std::ofstream("waiting.txt") << "waiting\\n";',
        '        std::string line;',
        '        std::getline(std::cin, line);',
        '        std::ofstream("stdin.txt") << line << \'\\n\';',
        '        std::cout << "read: " << line << std::endl;',
        '    }',
        '    return 0;',
        '}',
        '',
      ].join('\n'),
    );
    writeFileSync(
      path.join(root(), 'tests', 'hello_test.cpp'),
      '#include "hello/hello.hpp"\n\n#include <gtest/gtest.h>\n\n#include <string>\n\nTEST(Greeting, NamesThePackage) {\n    const std::string expected = "Hello from hello!";\n    EXPECT_EQ(expected, hello::greeting());\n}\n',
    );
  });

  teardown(function () {
    const test = this.currentTest;
    if (RESULTS !== undefined && test !== undefined) {
      const result = test.state === 'passed' ? 'pass' : `FAIL: ${test.err?.message ?? String(test.state)}`;
      appendFileSync(RESULTS, `| ${DEBUGGER} | ${test.title} | ${result} | ${observed} |\n`);
    }
    observed = '';
  });

  test('stops in main, reads a variable, runs to the end', async function () {
    this.timeout(TIMEOUT);
    assert.equal(await debugToBreakpoint('src/main.cpp', 9, false, 'answer'), '42');
  });

  test('stops in a test, reads a variable, runs to the end', async function () {
    this.timeout(TIMEOUT);
    const run = debugToBreakpoint('tests/hello_test.cpp', 9, true, 'expected');
    if (!CODELLDB_CRASHES) {
      assert.match(await run, /Hello from hello!/);
      return;
    }
    const outcome = await run.then(
      (value) => ({ crashed: false, detail: value }),
      (error: unknown) => ({
        crashed: String(error).includes('the answer of codelldb to variables'),
        detail: String(error),
      }),
    );
    assert.ok(
      outcome.crashed,
      `CodeLLDB no longer crashes on the variables of a googletest test (${outcome.detail}): reconsider its place in auto on Linux, the readme and this test.`,
    );
    observe('the expected crash: no answer to the variables request');
  });

  test('the program reads standard input and writes its output where the readme says', async function () {
    this.timeout(TIMEOUT);
    const waiting = path.join(root(), 'waiting.txt');
    const received = path.join(root(), 'stdin.txt');
    rmSync(waiting, { force: true });
    rmSync(received, { force: true });
    const session = await startedSession(() =>
      vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: 'fracht',
        request: 'launch',
        name: 'Read a line',
        program: 'hello',
        args: ['--read'],
      }),
    );
    await waitFor('the program waiting for its input', () => existsSync(waiting) || ended.has(session) || undefined);
    let terminal: vscode.Terminal | undefined;
    if (terminalProcesses.has(session)) {
      const processIds = await Promise.all(vscode.window.terminals.map((candidate) => candidate.processId));
      terminal = vscode.window.terminals[processIds.indexOf(Number(terminalProcesses.get(session)))];
      assert.notEqual(terminal, undefined, `no terminal has the process ${String(terminalProcesses.get(session))}`);
    }
    if (terminal === undefined) {
      // Without a terminal, standard input is whatever the debugger gives; a program that waits on
      // it is stopped here.
      await waitFor('the end of the session', () => ended.has(session) || undefined, 5_000).catch(() =>
        vscode.debug.stopDebugging(session),
      );
    } else {
      terminal.sendText('typed in the terminal');
    }
    await waitFor('the end of the session', () => ended.has(session) || undefined, 60_000);
    const input = existsSync(received) ? readFileSync(received, 'utf8').trim() : undefined;
    const inDebugConsole = (programOutput.get(session) ?? '').includes('Hello from hello! 42');
    observe(
      `terminal ${terminal === undefined ? 'none' : JSON.stringify(terminal.name)}; standard input ${input === undefined ? 'not read' : JSON.stringify(input)}; output ${inDebugConsole ? 'in the Debug Console' : 'not in the Debug Console'}`,
    );
    if (DEBUGGER === 'cpptools' && process.platform === 'darwin') {
      assert.equal(terminal, undefined);
      assert.ok(inDebugConsole);
    } else {
      assert.notEqual(terminal, undefined);
      assert.equal(input, 'typed in the terminal');
      assert.ok(!inDebugConsole);
    }
  });
});
