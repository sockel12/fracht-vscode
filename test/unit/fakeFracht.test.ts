import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnose } from '../fake-fracht/main';

test('the fake reports unknown keys in [package] only', () => {
  const diagnostics = diagnose('[package]\nname = "a"\nedition = "2026"\n\n[dependencies]\nedition = "1"\n');
  assert.deepEqual(
    diagnostics.map((d) => [d.range.start.line, d.range.start.character, d.message]),
    [[2, 0, 'unknown key `edition` in [package]']],
  );
});
