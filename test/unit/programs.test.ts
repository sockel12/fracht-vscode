import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseMetadata, type Metadata } from '../../src/core/metadata';
import {
  decideProgram,
  executables,
  findExecutable,
  missingExecutableMessage,
  namedExecutable,
  noProgramMessage,
  orderByLast,
  readMetadataResult,
  unknownExecutableMessage,
} from '../../src/core/programs';

const TEXT = JSON.stringify({
  format: 1,
  fracht: '0.4.0',
  package: { name: 'app', version: '0.1.0', directory: '/home/you/app', manifest: '/home/you/app/Fracht.toml' },
  build: { profile: 'dev', directory: '/home/you/app/build/dev', 'compile-commands': '/home/you/app/build/cc.json' },
  programs: [
    { name: 'app', path: '/home/you/app/build/dev/bin/app', sources: ['src/main.cpp'] },
    { name: 'zip', path: '/home/you/app/build/dev/bin/zip', sources: ['src/bin/zip.cpp'] },
  ],
  tests: [{ name: 'app', path: '/home/you/app/build/dev/bin/app-tests', sources: [], googletest: true }],
});

function metadata(): Metadata {
  const parsed = parseMetadata(TEXT);
  assert.ok(parsed.ok);
  return parsed.metadata;
}

describe('executables', () => {
  test('programs in fracht order, then test programs', () => {
    assert.deepEqual(
      executables(metadata(), true).map((e) => `${e.kind} ${e.name} ${e.path}`),
      [
        'program app /home/you/app/build/dev/bin/app',
        'program zip /home/you/app/build/dev/bin/zip',
        'test app /home/you/app/build/dev/bin/app-tests',
      ],
    );
    assert.equal(executables(metadata(), false).length, 2);
  });

  test('a program and a test program of the same name are told apart', () => {
    assert.equal(findExecutable(metadata(), 'test', 'app')?.path, '/home/you/app/build/dev/bin/app-tests');
    assert.equal(findExecutable(metadata(), 'program', 'app')?.path, '/home/you/app/build/dev/bin/app');
    assert.equal(findExecutable(metadata(), 'test', 'zip'), undefined);
  });
});

test('orderByLast puts the last choice first and keeps the rest', () => {
  const items = executables(metadata(), true);
  assert.deepEqual(
    orderByLast(items, 'test:app').map((e) => `${e.kind}:${e.name}`),
    ['test:app', 'program:app', 'program:zip'],
  );
  assert.deepEqual(orderByLast(items, 'program:gone'), items);
  assert.deepEqual(orderByLast(items, undefined), items);
});

describe('decideProgram', () => {
  const all = executables(metadata(), true);
  const only = all.slice(0, 1);
  const names = (decision: ReturnType<typeof decideProgram>): string =>
    decision.kind === 'ask' ? 'ask' : `${decision.executable.kind}:${decision.executable.name}`;

  test('F5 asks when there is no last one', () => {
    assert.equal(names(decideProgram(all, undefined, false)), 'ask');
  });

  test('F5 asks when the last one is gone', () => {
    assert.equal(names(decideProgram(all, 'program:gone', false)), 'ask');
    assert.equal(names(decideProgram(all, 'test:zip', false)), 'ask');
  });

  test('F5 starts the last one when it is present', () => {
    assert.equal(names(decideProgram(all, 'program:zip', false)), 'program:zip');
  });

  test('F5 starts a test program that was the last one', () => {
    assert.equal(names(decideProgram(all, 'test:app', false)), 'test:app');
  });

  test('the command always asks', () => {
    assert.equal(names(decideProgram(all, 'program:zip', true)), 'ask');
    assert.equal(names(decideProgram(all, undefined, true)), 'ask');
  });

  test('one candidate is started without a question, with or without a last one', () => {
    for (const ask of [false, true]) {
      assert.equal(names(decideProgram(only, undefined, ask)), 'program:app');
      assert.equal(names(decideProgram(only, 'program:gone', ask)), 'program:app');
    }
  });
});

test('messages', () => {
  assert.equal(
    noProgramMessage('zip'),
    'package `zip` has no program to run: add src/main.cpp or src/bin/<name>.cpp to get one; Fracht.toml needs no change.',
  );
  assert.equal(
    unknownExecutableMessage('app', 'program', 'pack', executables(metadata(), true)),
    'package `app` has no program `pack`; its programs: app, zip.',
  );
});

describe('readMetadataResult', () => {
  test('reads the output', () => {
    const result = readMetadataResult('/home/you/app', {
      kind: 'exited',
      exitCode: 0,
      signal: null,
      stdout: TEXT,
      stderr: '',
    });
    assert.ok(result.ok);
    assert.equal(result.metadata.package.name, 'app');
  });

  test("a failure gives fracht's message", () => {
    assert.deepEqual(
      readMetadataResult('/home/you/app', {
        kind: 'exited',
        exitCode: 1,
        signal: null,
        stdout: '',
        stderr: 'error: Fracht.toml: TOML parse error at line 2\n',
      }),
      {
        ok: false,
        message: '`fracht metadata` failed in /home/you/app: error: Fracht.toml: TOML parse error at line 2',
      },
    );
    assert.deepEqual(
      readMetadataResult('/home/you/app', { kind: 'spawn-failed', code: 'ENOENT', message: 'spawn fracht ENOENT' }),
      { ok: false, message: '`fracht metadata` could not be started in /home/you/app: spawn fracht ENOENT.' },
    );
  });

  test('output that does not fit says where', () => {
    const result = readMetadataResult('/home/you/app', {
      kind: 'exited',
      exitCode: 0,
      signal: null,
      stdout: '{"format": 1}',
      stderr: '',
    });
    assert.deepEqual(result, {
      ok: false,
      message: 'In /home/you/app, the output of `fracht metadata` cannot be read: `fracht` is missing.',
    });
  });
});

describe('namedExecutable', () => {
  test('the program of the configuration, as a program or a test program', () => {
    assert.deepEqual(namedExecutable({ program: 'zip', test: false, ask: false }, 'program:app'), {
      kind: 'program',
      name: 'zip',
    });
    assert.deepEqual(namedExecutable({ program: 'app', test: true, ask: true }, undefined), {
      kind: 'test',
      name: 'app',
    });
  });

  test('without a name, F5 takes the program started last, and nothing else', () => {
    assert.deepEqual(namedExecutable({ test: false, ask: false }, 'program:zip'), { kind: 'program', name: 'zip' });
    assert.equal(namedExecutable({ test: false, ask: false }, 'test:app'), undefined);
    assert.equal(namedExecutable({ test: false, ask: false }, 'program:'), undefined);
    assert.equal(namedExecutable({ test: false, ask: false }, undefined), undefined);
    assert.equal(namedExecutable({ test: false, ask: true }, 'program:zip'), undefined);
  });
});

describe('missingExecutableMessage', () => {
  test('names the ones the package has', () => {
    assert.equal(
      missingExecutableMessage(metadata(), { kind: 'program', name: 'nope' }),
      'package `app` has no program `nope`; its programs: app, zip.',
    );
  });
});
