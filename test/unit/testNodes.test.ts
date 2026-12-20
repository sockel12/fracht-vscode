import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestList } from '../../src/core/googletestList';
import { chooseCases, parseTestId, testId, type TestNode } from '../../src/core/testNodes';
import {
  cannotRunMessage,
  describeExit,
  exitedNormally,
  interruptedMessage,
  isForeignProgram,
  ranThroughShell,
} from '../../src/core/testMessages';

const DIRECTORY = '/home/you/app';

const nodes: TestNode[] = [
  { kind: 'package', directory: DIRECTORY },
  { kind: 'program', directory: DIRECTORY, program: 'app' },
  { kind: 'suite', directory: DIRECTORY, program: 'app', suite: 'Small/Parity' },
  { kind: 'case', directory: DIRECTORY, program: 'app', suite: 'Small/Parity', name: 'IsEven/1' },
];

test('ids name the item and read back', () => {
  for (const node of nodes) {
    assert.deepEqual(parseTestId(testId(node)), node);
  }
  assert.equal(parseTestId('untrusted'), undefined);
  assert.equal(parseTestId('["case","/a","b"]'), undefined);
  assert.equal(parseTestId('["program","/a",3]'), undefined);
});

const list: TestList = [
  {
    name: 'Greeting',
    cases: [
      { suite: 'Greeting', name: 'SaysHello' },
      { suite: 'Greeting', name: 'DISABLED_Later' },
    ],
  },
  {
    name: 'Small/Parity',
    cases: [
      { suite: 'Small/Parity', name: 'IsEven/0' },
      { suite: 'Small/Parity', name: 'IsEven/1' },
    ],
  },
];

const suite = (name: string): TestNode => ({ kind: 'suite', directory: DIRECTORY, program: 'app', suite: name });
const testCase = (suiteName: string, name: string): TestNode => ({
  kind: 'case',
  directory: DIRECTORY,
  program: 'app',
  suite: suiteName,
  name,
});

test('a package or program without exclusions runs whole, as fracht test would', () => {
  assert.deepEqual(chooseCases(DIRECTORY, 'app', list, [nodes[0] ?? suite('')], []), { kind: 'all' });
  assert.deepEqual(chooseCases(DIRECTORY, 'app', undefined, [nodes[1] ?? suite('')], []), { kind: 'all' });
  assert.equal(chooseCases(DIRECTORY, 'other', list, [nodes[1] ?? suite('')], []), undefined);
  assert.equal(chooseCases('/elsewhere', 'app', list, [nodes[0] ?? suite('')], []), undefined);
});

test('a suite brings its tests, but not the disabled ones', () => {
  assert.deepEqual(chooseCases(DIRECTORY, 'app', list, [suite('Greeting')], []), {
    kind: 'some',
    names: new Set(['Greeting.SaysHello']),
  });
});

test('a disabled test chosen by itself is chosen', () => {
  assert.deepEqual(chooseCases(DIRECTORY, 'app', list, [testCase('Greeting', 'DISABLED_Later')], []), {
    kind: 'some',
    names: new Set(['Greeting.DISABLED_Later']),
  });
});

test('exclusions take tests out of a program', () => {
  assert.deepEqual(
    chooseCases(DIRECTORY, 'app', list, [nodes[1] ?? suite('')], [testCase('Small/Parity', 'IsEven/0')]),
    { kind: 'some', names: new Set(['Greeting.SaysHello', 'Small/Parity.IsEven/1']) },
  );
  assert.equal(chooseCases(DIRECTORY, 'app', list, [suite('Greeting')], [nodes[1] ?? suite('')]), undefined);
});

test('exits and fracht words for a program that cannot run here', () => {
  assert.equal(describeExit({ code: 3, signal: null }), 'it exited with code 3');
  assert.equal(
    interruptedMessage({ code: null, signal: 'SIGABRT' }),
    'The test program ended while this test ran: it was ended by signal SIGABRT.',
  );
  assert.equal(exitedNormally({ code: 1, signal: null }), true);
  assert.equal(exitedNormally({ code: 134, signal: null }), false);
  assert.equal(isForeignProgram('ENOEXEC', -8, true), true);
  assert.equal(isForeignProgram(undefined, -86, true), true);
  assert.equal(isForeignProgram('ENOENT', -2, false), false);
  const elf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46]);
  assert.equal(ranThroughShell(127, elf), true);
  assert.equal(ranThroughShell(126, new Uint8Array([0xcf, 0xfa, 0xed, 0xfe])), true);
  assert.equal(ranThroughShell(1, elf), false);
  assert.equal(ranThroughShell(127, new TextEncoder().encode('#!/b')), false);
  assert.equal(
    cannotRunMessage('/b/app-tests', 'spawn ENOEXEC', 'aarch64-linux-gnu'),
    'cannot run /b/app-tests: spawn ENOEXEC\n  it was built for aarch64-linux-gnu and cannot run on this machine; copy it to a machine of that target and run it there',
  );
});
