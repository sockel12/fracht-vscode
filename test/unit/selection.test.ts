import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTarget, describeSelection, readSelection, readTargets, rememberTarget } from '../../src/core/selection';

test('checkTarget follows fracht', () => {
  for (const target of ['aarch64-linux-gnu', 'x86_64-linux-musl', 'arm-linux-gnueabihf', 'i686_w64.x']) {
    assert.equal(checkTarget(target), undefined, target);
  }
  for (const target of ['', ' ', '-x86', '.x', 'x86 64', 'a/b', 'a;rm']) {
    assert.notEqual(checkTarget(target), undefined, target);
  }
});

test('readSelection keeps only what fits', () => {
  assert.deepEqual(readSelection(undefined), { profile: 'dev' });
  assert.deepEqual(readSelection({ profile: 'release', target: 'aarch64-linux-gnu' }), {
    profile: 'release',
    target: 'aarch64-linux-gnu',
  });
  assert.deepEqual(readSelection({ profile: 'fast', target: 'a b' }), { profile: 'dev' });
});

test('targets used before: newest first, no duplicates, at most the limit', () => {
  assert.deepEqual(rememberTarget(['a', 'b', 'c'], 'b', 3), ['b', 'a', 'c']);
  assert.deepEqual(rememberTarget(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b']);
  assert.deepEqual(readTargets(['a', 7, 'b c', 'x86_64-linux-musl']), ['a', 'x86_64-linux-musl']);
  assert.deepEqual(readTargets('a'), []);
});

test('describeSelection', () => {
  assert.equal(describeSelection({ profile: 'dev' }), 'dev');
  assert.equal(describeSelection({ profile: 'release', target: 'aarch64-linux-gnu' }), 'release · aarch64-linux-gnu');
});
