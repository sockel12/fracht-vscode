import assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import { frachtHome, isServedFile, servedFilePatterns, type FilePattern } from '../../src/core/servedFiles';

describe('frachtHome', () => {
  test('FRACHT_HOME wins', () => {
    assert.equal(frachtHome({ FRACHT_HOME: '/srv/fracht', HOME: '/home/you' }, '/work'), '/srv/fracht');
  });

  test('a relative FRACHT_HOME counts from the working directory', () => {
    assert.equal(frachtHome({ FRACHT_HOME: 'cache/fracht' }, '/work'), '/work/cache/fracht');
  });

  test('else ~/.fracht', () => {
    assert.equal(frachtHome({ FRACHT_HOME: '', HOME: '/home/you' }, '/work'), '/home/you/.fracht');
  });

  test('none without HOME', () => {
    assert.equal(frachtHome({}, '/work'), undefined);
  });
});

function served(patterns: readonly FilePattern[], file: string): boolean {
  return patterns.some((pattern) =>
    pattern.base === undefined
      ? path.matchesGlob(file, pattern.pattern)
      : path.dirname(file) === pattern.base && path.matchesGlob(path.basename(file), pattern.pattern),
  );
}

describe('servedFilePatterns', () => {
  const patterns = servedFilePatterns('/srv/fracht home');

  const cases: [string, boolean][] = [
    ['/work/app/Fracht.toml', true],
    ['/work/app/libs/zip/Fracht.toml', true],
    ['/work/app/.fracht/config.toml', true],
    ['/work/.fracht/config.toml', true],
    ['/home/you/.fracht/config.toml', true],
    ['/srv/fracht home/config.toml', true],
    ['/srv/fracht home/credentials.toml', true],
    ['/work/app/.fracht/credentials.toml', false],
    ['/work/app/config.toml', false],
    ['/work/app/Cargo.toml', false],
    ['/work/app/fracht.toml', false],
    ['/srv/fracht home/registry/config.toml', false],
  ];
  for (const [file, expected] of cases) {
    test(`${file} is ${expected ? '' : 'not '}served`, () => {
      assert.equal(served(patterns, file), expected);
      assert.equal(isServedFile(file, '/srv/fracht home'), expected, 'isServedFile agrees');
    });
  }

  test('without a home only the files anywhere', () => {
    assert.deepEqual(servedFilePatterns(undefined), [
      { pattern: '**/Fracht.toml' },
      { pattern: '**/.fracht/config.toml' },
    ]);
  });
});
