import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { joinArguments, readArguments, splitArguments } from '../../src/core/programArguments';

describe('splitArguments', () => {
  const cases: [string, string[]][] = [
    ['', []],
    ['   ', []],
    ['a b\tc', ['a', 'b', 'c']],
    [`"two words" 'single $HOME' *.txt`, ['two words', 'single $HOME', '*.txt']],
    [`a"b c"d`, ['ab cd']],
    [`"" ''`, ['', '']],
    [`"say \\"hi\\" \\\\ \\n"`, ['say "hi" \\ \\n']],
    [`it\\'s a\\ b`, ["it's", 'a b']],
  ];
  for (const [text, args] of cases) {
    test(JSON.stringify(text), () => {
      assert.deepEqual(splitArguments(text), { ok: true, args });
    });
  }

  for (const [text, problem] of [
    [`'open`, "A ' is not closed."],
    [`"open`, 'A " is not closed.'],
    ['end\\', 'A \\ at the end escapes nothing.'],
  ] as const) {
    test(`refuses ${JSON.stringify(text)}`, () => {
      assert.deepEqual(splitArguments(text), { ok: false, problem });
    });
  }
});

test('joinArguments gives what splitArguments reads back', () => {
  const args = ['plain', 'two words', "it's", '', '$HOME', 'a"b'];
  assert.deepEqual(splitArguments(joinArguments(args)), { ok: true, args });
});

test('readArguments keeps only strings', () => {
  assert.deepEqual(readArguments(['a', 1, 'b']), ['a', 'b']);
  assert.deepEqual(readArguments('a b'), []);
});
