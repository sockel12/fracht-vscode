import assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import {
  classifyVersionProbe,
  findOnPath,
  parsePathSetting,
  versionCommand,
  type ProcessResult,
} from '../../src/core/discovery';

const HOME = '/home/you';

describe('parsePathSetting', () => {
  test('empty, blank or missing means PATH', () => {
    for (const value of [undefined, null, '', '   ']) {
      assert.deepEqual(parsePathSetting(value, HOME), { kind: 'search-path' });
    }
  });

  test('takes an absolute path, normalized', () => {
    assert.deepEqual(parsePathSetting(' /opt/fracht/bin/../bin/fracht ', HOME), {
      kind: 'setting',
      program: '/opt/fracht/bin/fracht',
    });
  });

  test('expands ~ to the home directory', () => {
    assert.deepEqual(parsePathSetting('~/bin/fracht', HOME), { kind: 'setting', program: '/home/you/bin/fracht' });
  });

  test('refuses a relative path', () => {
    assert.deepEqual(parsePathSetting('bin/fracht', HOME), {
      kind: 'setting-invalid',
      value: 'bin/fracht',
      reason: 'it is not an absolute path',
    });
  });

  test('refuses a value that is not a string', () => {
    assert.deepEqual(parsePathSetting(42, HOME), { kind: 'setting-invalid', value: '42', reason: 'it is not a text' });
  });
});

describe('findOnPath', () => {
  const present = new Set(['/usr/local/bin/fracht', '/opt/bin/fracht']);
  const isFile = (candidate: string): boolean => present.has(candidate);

  test('takes the first directory that has the program', () => {
    const pathVariable = ['/usr/bin', '/usr/local/bin', '/opt/bin'].join(path.delimiter);
    assert.equal(findOnPath('fracht', pathVariable, isFile), '/usr/local/bin/fracht');
  });

  test('skips empty and relative entries', () => {
    const pathVariable = ['', 'local/bin', '/opt/bin'].join(path.delimiter);
    assert.equal(
      findOnPath('fracht', pathVariable, (candidate) => candidate === 'local/bin/fracht' || isFile(candidate)),
      '/opt/bin/fracht',
    );
  });

  test('finds nothing without PATH', () => {
    assert.equal(findOnPath('fracht', undefined, isFile), undefined);
  });
});

describe('classifyVersionProbe', () => {
  const program = '/usr/local/bin/fracht';
  const exited = (stdout: string, exitCode: number | null = 0, signal: string | null = null): ProcessResult => ({
    kind: 'exited',
    exitCode,
    signal,
    stdout,
    stderr: 'some error\n',
  });

  test('0.4.0 is ready', () => {
    assert.deepEqual(classifyVersionProbe(program, 'path', exited('fracht 0.4.0 (abc 2027-01-01)\n')), {
      kind: 'ready',
      program,
      source: 'path',
      version: { major: 0, minor: 4, patch: 0, preRelease: [] },
    });
  });

  test('0.3.0 is too old', () => {
    assert.equal(classifyVersionProbe(program, 'path', exited('fracht 0.3.0 (7ad70b209 2026-12-20)')).kind, 'too-old');
  });

  test('a pre-release of 0.4.0 is too old', () => {
    assert.equal(classifyVersionProbe(program, 'path', exited('fracht 0.4.0-rc.1')).kind, 'too-old');
  });

  test('other output is unrecognized', () => {
    assert.deepEqual(classifyVersionProbe(program, 'setting', exited('hello\n')), {
      kind: 'unrecognized',
      program,
      source: 'setting',
      output: 'hello',
    });
  });

  test('a non-zero exit fails', () => {
    assert.deepEqual(classifyVersionProbe(program, 'path', exited('', 2)), {
      kind: 'failed',
      program,
      source: 'path',
      ending: 'exited with code 2',
      stderr: 'some error',
    });
  });

  test('a signal fails', () => {
    const status = classifyVersionProbe(program, 'path', exited('', null, 'SIGKILL'));
    assert.equal(status.kind === 'failed' ? status.ending : undefined, 'was ended by the signal SIGKILL');
  });

  test('ENOENT from the setting names the program', () => {
    const result: ProcessResult = { kind: 'spawn-failed', code: 'ENOENT', message: 'spawn ENOENT' };
    assert.deepEqual(classifyVersionProbe(program, 'setting', result), {
      kind: 'not-found',
      source: 'setting',
      program,
    });
    assert.deepEqual(classifyVersionProbe(program, 'path', result), { kind: 'not-found', source: 'path' });
  });

  test('EACCES cannot run', () => {
    const result: ProcessResult = { kind: 'spawn-failed', code: 'EACCES', message: 'spawn EACCES' };
    assert.deepEqual(classifyVersionProbe(program, 'setting', result), {
      kind: 'cannot-run',
      program,
      source: 'setting',
      reason: 'permission denied (EACCES)',
    });
  });
});

test('versionCommand is a program and its arguments', () => {
  assert.deepEqual(versionCommand('/a b/fracht'), { program: '/a b/fracht', args: ['--version'] });
});
