import * as assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { frachtApi, root, waitFor, waitForSnapshot } from '../integration/helpers';

// Runs only with FRACHT_TEST_FRACHT and FRACHT_TEST_REAL_DEBUGGERS: a real fracht, and a real
// debugger extension in the extensions directory of the run (see CONTRIBUTING.md).
const DEBUGGER = process.env.FRACHT_TEST_DEBUGGER ?? '';
const TIMEOUT = 300_000;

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

async function variable(stop: Stop, name: string): Promise<string> {
  const trace: unknown = await stop.session.customRequest('stackTrace', { threadId: stop.threadId, levels: 1 });
  const frame = list(trace, 'stackFrames')[0];
  const scopes: unknown = await stop.session.customRequest('scopes', { frameId: field(frame, 'id') });
  for (const scope of list(scopes, 'scopes')) {
    const variables: unknown = await stop.session.customRequest('variables', {
      variablesReference: field(scope, 'variablesReference'),
    });
    const found = list(variables, 'variables').find((candidate) => field(candidate, 'name') === name);
    if (found !== undefined) {
      console.log(
        `${DEBUGGER}: stopped in ${String(field(frame, 'name'))} line ${String(field(frame, 'line'))}; ${name} = ${String(field(found, 'value'))}`,
      );
      return String(field(found, 'value'));
    }
  }
  throw new Error(`no variable ${name} in the frame ${JSON.stringify(frame)}`);
}

async function debugToBreakpoint(file: string, line: number, test: boolean, name: string): Promise<string> {
  const breakpoint = new vscode.SourceBreakpoint(
    new vscode.Location(vscode.Uri.file(path.join(root(), file)), new vscode.Position(line - 1, 0)),
  );
  vscode.debug.addBreakpoints([breakpoint]);
  try {
    const before = stops.length;
    assert.equal(await vscode.commands.executeCommand('fracht.debug', 'hello', test), true);
    const stop = await waitFor('the stop at the breakpoint', () => stops[before], TIMEOUT);
    const value = await variable(stop, name);
    // A line can have several places in the program, such as a macro of googletest, and each one stops.
    let continued = before;
    await waitFor(
      'the end of the session',
      async () => {
        for (const next of stops.slice(continued)) {
          await next.session.customRequest('continue', { threadId: next.threadId });
          continued++;
        }
        return ended.has(stop.session) || undefined;
      },
      60_000,
    );
    return value;
  } finally {
    vscode.debug.removeBreakpoints([breakpoint]);
  }
}

suite(`debugging with a real ${DEBUGGER}`, () => {
  suiteSetup(async () => {
    await vscode.workspace
      .getConfiguration('fracht')
      .update('debug.debugger', DEBUGGER, vscode.ConfigurationTarget.Global);
    vscode.debug.registerDebugAdapterTrackerFactory('*', {
      createDebugAdapterTracker: (session) => ({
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
      'fracht found',
      (s) => s.fracht?.kind === 'ready' && s.packages.length > 0,
    );
    writeFileSync(
      path.join(root(), 'src', 'main.cpp'),
      "#include \"hello/hello.hpp\"\n\n#include <iostream>\n\nint main() {\n    int answer = 42;\n    std::cout << hello::greeting() << ' ' << answer << '\\n';\n    return 0;\n}\n",
    );
    writeFileSync(
      path.join(root(), 'tests', 'hello_test.cpp'),
      '#include "hello/hello.hpp"\n\n#include <gtest/gtest.h>\n\n#include <string>\n\nTEST(Greeting, NamesThePackage) {\n    const std::string expected = "Hello from hello!";\n    EXPECT_EQ(expected, hello::greeting());\n}\n',
    );
  });

  test('stops in main, reads a variable, runs to the end', async function () {
    this.timeout(TIMEOUT);
    assert.equal(await debugToBreakpoint('src/main.cpp', 7, false, 'answer'), '42');
  });

  test('stops in a test, reads a variable, runs to the end', async function () {
    this.timeout(TIMEOUT);
    assert.match(await debugToBreakpoint('tests/hello_test.cpp', 9, true, 'expected'), /Hello from hello!/);
  });
});
