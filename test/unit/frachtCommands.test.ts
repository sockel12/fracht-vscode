import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  addArgs,
  backgroundCompdbArgs,
  checkPackageName,
  messageSteps,
  metadataArgs,
  newArgs,
  runArgs,
  testBuildStep,
  readTaskDefinition,
  TASK_COMMANDS,
  taskArgs,
  testBuildArgs,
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

describe('messageSteps', () => {
  test('build and lint: one command with JSON messages', () => {
    assert.deepEqual(messageSteps('build', RELEASE_ARM, ['-j', '2']), [
      {
        args: ['build', '--message-format', 'json', '--release', '--target', 'aarch64-linux-gnu', '-j', '2'],
        messages: { kind: 'build', source: 'fracht build' },
      },
    ]);
    assert.deepEqual(messageSteps('tidy', { profile: 'dev' }, ['src/main.cpp']), [
      { args: ['tidy', '--message-format', 'json', 'src/main.cpp'], messages: { kind: 'lint', source: 'clang-tidy' } },
    ]);
  });

  test('test: the tests are built with JSON messages, then run as before', () => {
    assert.deepEqual(messageSteps('test', { profile: 'release' }, ['--test', 'unit', 'Parser.*', '--', '-v']), [
      {
        args: ['test', '--no-run', '--message-format', 'json', '--release', '--test', 'unit'],
        messages: { kind: 'build', source: 'fracht test' },
      },
      { args: ['test', '--release', '--test', 'unit', 'Parser.*', '--', '-v'], environment: { GTEST_COLOR: 'yes' } },
    ]);
  });

  test("test without colors leaves googletest's own choice", () => {
    assert.deepEqual(messageSteps('test', { profile: 'dev' }, [], false)?.[1], { args: ['test'] });
  });

  test('the other commands run as they are', () => {
    for (const command of ['clean', 'fmt-check', 'compdb', 'doctor'] as const) {
      assert.equal(messageSteps(command, RELEASE_ARM), undefined);
    }
  });
});

test('testBuildArgs keeps the options of fracht test, not the filter and not what follows --', () => {
  assert.deepEqual(
    testBuildArgs(['-j', '4', 'Suite.*', '--locked', '--jobs=2', '-C', 'libs/zip', '--', '--gtest_repeat=3']),
    ['-j', '4', '--locked', '--jobs=2', '-C', 'libs/zip'],
  );
});

test('the background refresh never uses the network', () => {
  assert.deepEqual(backgroundCompdbArgs({ profile: 'dev' }, false), ['compdb', '--offline']);
  assert.deepEqual(backgroundCompdbArgs(RELEASE_ARM, false), [
    'compdb',
    '--release',
    '--target',
    'aarch64-linux-gnu',
    '--offline',
  ]);
});

test('the background refresh leaves an existing Fracht.lock as it is', () => {
  assert.deepEqual(backgroundCompdbArgs({ profile: 'dev' }, true), ['compdb', '--offline', '--locked']);
  assert.deepEqual(taskArgs('compdb', { profile: 'dev' }), ['compdb'], 'Write Compile Commands may change it');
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

test('run: the selection, then --bin, and the arguments after --', () => {
  assert.deepEqual(taskArgs('run', RELEASE_ARM, runArgs('zip', ['a.zip', '--', '-x'])), [
    'run',
    '--release',
    '--target',
    'aarch64-linux-gnu',
    '--bin',
    'zip',
    '--',
    'a.zip',
    '--',
    '-x',
  ]);
  assert.deepEqual(runArgs('hello', []), ['--bin', 'hello']);
  assert.deepEqual(readTaskDefinition({ type: 'fracht', command: 'run', args: ['--bin', 'zip'] }), {
    command: 'run',
    args: ['--bin', 'zip'],
  });
});

test('metadata takes the profile and the target', () => {
  assert.deepEqual(metadataArgs({ profile: 'dev' }), ['metadata']);
  assert.deepEqual(metadataArgs(RELEASE_ARM), ['metadata', '--release', '--target', 'aarch64-linux-gnu']);
});

test('one test program is built with JSON messages', () => {
  assert.deepEqual(testBuildStep({ profile: 'release' }, 'unit'), {
    args: ['test', '--no-run', '--message-format', 'json', '--release', '--test', 'unit'],
    messages: { kind: 'build', source: 'fracht test' },
  });
});
