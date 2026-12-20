import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeCommand } from '../../src/core/command';

test('describeCommand quotes only what needs it', () => {
  assert.equal(describeCommand({ program: '/usr/bin/fracht', args: ['--version'] }), '/usr/bin/fracht --version');
  assert.equal(describeCommand({ program: "/it's here/fracht", args: ['lsp'] }), `'/it'\\''s here/fracht' lsp`);
});
