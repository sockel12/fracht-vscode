import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { compareVersions, formatVersion, parseVersionOutput, type Version } from '../../src/core/version';

function version(text: string): Version {
  const parsed = parseVersionOutput(`fracht ${text}`);
  assert.ok(parsed, `fracht ${text} should parse`);
  return parsed;
}

describe('parseVersionOutput', () => {
  test('reads the version with commit and date', () => {
    assert.deepEqual(parseVersionOutput('fracht 0.3.0 (7ad70b209 2026-12-20)\n'), {
      major: 0,
      minor: 3,
      patch: 0,
      preRelease: [],
    });
  });

  test('reads the version without the part in parentheses', () => {
    assert.deepEqual(parseVersionOutput('fracht 1.12.3'), { major: 1, minor: 12, patch: 3, preRelease: [] });
  });

  test('reads a pre-release and ignores build metadata', () => {
    assert.deepEqual(parseVersionOutput('fracht 0.4.0-rc.1+abc (x)'), {
      major: 0,
      minor: 4,
      patch: 0,
      preRelease: ['rc', '1'],
    });
  });

  test('looks only at the first line', () => {
    assert.equal(formatVersion(version('0.4.0\nsomething else')), '0.4.0');
  });

  for (const output of [
    '',
    'cargo 1.80.0',
    'fracht',
    'fracht 0.4',
    'fracht 01.2.3',
    'fracht 0.4.0 extra',
    'Fracht 0.4.0',
  ]) {
    test(`refuses ${JSON.stringify(output)}`, () => {
      assert.equal(parseVersionOutput(output), undefined);
    });
  }
});

describe('compareVersions', () => {
  const ordered = [
    '0.3.0',
    '0.4.0-alpha',
    '0.4.0-alpha.1',
    '0.4.0-alpha.beta',
    '0.4.0-beta.2',
    '0.4.0-beta.11',
    '0.4.0-rc.1',
    '0.4.0',
    '0.4.1',
    '0.10.0',
    '1.0.0',
  ];
  for (let i = 0; i + 1 < ordered.length; i++) {
    const lower = ordered[i] ?? '';
    const higher = ordered[i + 1] ?? '';
    test(`${lower} < ${higher}`, () => {
      assert.equal(compareVersions(version(lower), version(higher)), -1);
      assert.equal(compareVersions(version(higher), version(lower)), 1);
    });
  }

  test('equal versions compare as 0', () => {
    assert.equal(compareVersions(version('0.4.0-rc.1'), version('0.4.0-rc.1')), 0);
  });
});
