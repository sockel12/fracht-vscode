import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize } from '../../src/core/statusSummary';

const ready = {
  kind: 'ready',
  program: '/usr/local/bin/fracht',
  source: 'path',
  version: { major: 0, minor: 4, patch: 2, preRelease: [] },
} as const;

test('shows the version in use and where it is', () => {
  assert.deepEqual(summarize(ready, 'running'), {
    text: 'fracht 0.4.2',
    detail: '/usr/local/bin/fracht, language server running',
    problem: false,
  });
});

test('a server that gave up is a problem', () => {
  assert.equal(summarize(ready, 'gave-up').problem, true);
});

test('not found', () => {
  assert.deepEqual(summarize({ kind: 'not-found', source: 'path' }, 'stopped'), {
    text: 'fracht not found',
    detail: 'not in PATH',
    problem: true,
  });
});

test('before the first check', () => {
  assert.equal(summarize(undefined, 'stopped').problem, false);
});
