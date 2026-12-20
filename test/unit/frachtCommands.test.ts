import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  addArgs,
  backgroundCompdbArgs,
  checkPackageName,
  newArgs,
  readTaskDefinition,
  TASK_COMMANDS,
  taskArgs,
} from '../../src/core/frachtCommands';

const RELEASE_ARM = { profile: 'release', target: 'aarch64-linux-gnu' } as const;

describe('taskArgs', () => {
  const expected: Record<(typeof TASK_COMMANDS)[number], string[]> = {
    build: ['build', '--release', '--target', 'aarch64-linux-gnu'],
    test: ['test', '--release', '--target', 'aarch64-linux-gnu'],
    clean: ['clean'],
    fmt: ['fmt'],
    'fmt-check': ['fmt', '--check'],
    tidy: ['tidy', '--release', '--target', 'aarch64-linux-gnu'],
    compdb: ['compdb', '--release', '--target', 'aarch64-linux-gnu'],
    doctor: ['doctor', '--target', 'aarch64-linux-gnu'],
    fetch: ['fetch'],
    update: ['update'],
    tree: ['tree'],
    vendor: ['vendor'],
    package: ['package'],
  };
  for (const command of TASK_COMMANDS) {
    test(command, () => {
      assert.deepEqual(taskArgs(command, RELEASE_ARM), expected[command]);
    });
  }

  test('dev without a target adds nothing', () => {
    assert.deepEqual(taskArgs('build', { profile: 'dev' }), ['build']);
  });

  test('extra arguments come last', () => {
    assert.deepEqual(taskArgs('build', { profile: 'dev' }, ['-j', '2']), ['build', '-j', '2']);
  });
});

test('the background refresh never uses the network', () => {
  assert.deepEqual(backgroundCompdbArgs({ profile: 'dev' }), ['compdb', '--offline']);
  assert.deepEqual(backgroundCompdbArgs(RELEASE_ARM), [
    'compdb',
    '--release',
    '--target',
    'aarch64-linux-gnu',
    '--offline',
  ]);
});

test('add takes name@requirement and --dev', () => {
  assert.deepEqual(addArgs(' fmt ', '', false), ['fmt']);
  assert.deepEqual(addArgs('fmt', ' >=10.2, <11 ', true), ['fmt@>=10.2, <11', '--dev']);
});

test('new', () => {
  assert.deepEqual(newArgs('hello', false), ['hello']);
  assert.deepEqual(newArgs('zip', true), ['zip', '--lib']);
});

test('checkPackageName follows the manifest', () => {
  for (const name of ['fmt', 'my-lib', 'a_1', 'a'.repeat(64)]) {
    assert.equal(checkPackageName(name), undefined, name);
  }
  for (const name of ['', 'Fmt', '1fmt', '-a', 'a b', 'a@1', 'a'.repeat(65)]) {
    assert.notEqual(checkPackageName(name), undefined, name);
  }
});

describe('readTaskDefinition', () => {
  test('reads a full definition', () => {
    assert.deepEqual(
      readTaskDefinition({
        type: 'fracht',
        command: 'build',
        args: ['-j', '2'],
        profile: 'release',
        target: 'x86_64-linux-musl',
        package: 'libs/zip',
      }),
      { command: 'build', args: ['-j', '2'], profile: 'release', target: 'x86_64-linux-musl', package: 'libs/zip' },
    );
  });

  test('only the command is needed', () => {
    assert.deepEqual(readTaskDefinition({ type: 'fracht', command: 'test' }), { command: 'test', args: [] });
  });

  for (const definition of [
    { command: 'publish' },
    { command: 'build', args: 'all' },
    { command: 'build', args: [1] },
    { command: 'build', profile: 'fast' },
    { command: 'build', target: 'a b' },
    { command: 'build', package: 3 },
    null,
  ]) {
    test(`refuses ${JSON.stringify(definition)}`, () => {
      assert.equal(readTaskDefinition(definition), undefined);
    });
  }
});
