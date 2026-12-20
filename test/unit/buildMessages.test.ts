import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { describe, test } from 'node:test';
import { parseMessageLine, terminalText, type BuildMessage } from '../../src/core/buildMessages';
import { sample, SAMPLES } from './samples';

type Reason = BuildMessage['reason'];
type Of<R extends Reason> = Extract<BuildMessage, { reason: R }>;

function only<R extends Reason>(name: string, reason: R): Of<R>[] {
  return sample(name)
    .map(parseMessageLine)
    .filter((message): message is Of<R> => message.reason === reason);
}

function first<R extends Reason>(name: string, reason: R): Of<R> {
  const [message] = only(name, reason);
  assert.ok(message !== undefined, `a ${reason} in ${name}`);
  return message;
}

describe('parseMessageLine on what fracht printed', () => {
  for (const file of readdirSync(SAMPLES).filter((name) => name.endsWith('.jsonl'))) {
    test(`${file}: every line is understood and the last one ends the build`, () => {
      const messages = sample(file.replace(/\.jsonl$/, '')).map(parseMessageLine);
      assert.deepEqual(
        messages.filter((message) => message.reason === 'not-understood' || message.reason === 'other'),
        [],
      );
      assert.equal(messages.at(-1)?.reason, 'build-finished');
    });
  }

  test('a warning in a header, with its flag', () => {
    assert.deepEqual(first('warning', 'compiler-message'), {
      reason: 'compiler-message',
      package: 'warn',
      severity: 'warning',
      message: "unused parameter 'unused'",
      option: '-Wunused-parameter',
      place: { file: '/home/you/warn/include/warn/warn.hpp', line: 8, column: 33 },
      notes: [],
      rendered:
        "In file included from /home/you/warn/src/warn.cpp:1:\n/home/you/warn/include/warn/warn.hpp:8:33: warning: unused parameter 'unused' [-Wunused-parameter]\n    8 | inline int twice(int value, int unused) {\n      |                                 ^\n",
    });
  });

  test('an error with the notes of a template instantiation, from a header', () => {
    const error = first('template-error', 'compiler-message');
    assert.equal(error.severity, 'error');
    assert.equal(error.option, undefined);
    assert.deepEqual(error.place, { file: '/home/you/shapes/include/shapes/measure.hpp', line: 7, column: 18 });
    assert.deepEqual(error.notes, [
      {
        message: "in instantiation of function template specialization 'shapes::size_of<Point>' requested here",
        place: { file: '/home/you/shapes/include/shapes/measure.hpp', line: 12, column: 12 },
      },
      {
        message: "in instantiation of function template specialization 'shapes::measure<Point>' requested here",
        place: { file: '/home/you/shapes/src/main.cpp', line: 9, column: 20 },
      },
    ]);
    assert.match(error.rendered, /^In file included from \/home\/you\/shapes\/src\/main\.cpp:1:\n/);
  });

  test("GCC's #pragma message is a note of its own", () => {
    assert.equal(first('overload-error-gcc', 'compiler-message').severity, 'note');
  });

  test('a link failure is tool output of the link step', () => {
    const output = first('link-error', 'tool-output');
    assert.equal(output.step, 'Linking link');
    assert.match(output.text, /^Undefined symbols for architecture arm64:\n/);
  });

  test('a manifest that is not TOML: fracht says where', () => {
    const message = first('manifest-error', 'fracht-message');
    assert.equal(message.severity, 'error');
    assert.deepEqual(message.place, { file: '/home/you/broken/Fracht.toml', line: 2, column: 15 });
    assert.match(message.message, /^\/home\/you\/broken\/Fracht\.toml: TOML parse error at line 2, column 15\n/);
  });

  test('an error of fracht without a place', () => {
    assert.deepEqual(only('missing-tests-directory', 'fracht-message'), [
      {
        reason: 'fracht-message',
        severity: 'error',
        message:
          'package `untested` has no `tests/` directory\n  a package keeps its files in include/, src/ and tests/; `fracht init` creates what is missing',
      },
    ]);
  });

  test('a clang-tidy finding names its check', () => {
    const finding = only('tidy', 'compiler-message').find(
      (message) => message.option === 'bugprone-easily-swappable-parameters',
    );
    assert.equal(finding?.notes.length, 2);
  });

  test('the end of a build', () => {
    assert.deepEqual(only('link-error', 'build-finished'), [{ reason: 'build-finished', success: false }]);
    assert.deepEqual(only('warning-again', 'build-finished'), [{ reason: 'build-finished', success: true }]);
  });
});

describe('parseMessageLine on what it does not know', () => {
  test('a reason it does not know', () => {
    assert.deepEqual(parseMessageLine('{"reason":"artifact","path":"/x"}'), { reason: 'other', name: 'artifact' });
  });

  test('keys it does not know are ignored', () => {
    assert.deepEqual(parseMessageLine('{"reason":"build-finished","success":true,"seconds":3}'), {
      reason: 'build-finished',
      success: true,
    });
  });

  for (const [line, problem] of [
    ['   Compiling hello src/main.cpp', 'it is not JSON'],
    ['{"reason":"build-finished"', 'it is not JSON'],
    ['[1,2]', 'is a list, not an object'],
    ['{"success":true}', '`reason` is missing'],
    ['{"reason":"build-finished","success":"yes"}', '`success` is a string, not true or false'],
    [
      '{"reason":"fracht-message","severity":"fatal","message":"x"}',
      '`severity` is "fatal", not error, warning or note',
    ],
    [
      '{"reason":"compiler-message","package":"a","severity":"error","message":"m","file":"/a.cpp","line":0,"notes":[],"rendered":""}',
      '`line` counts from 1',
    ],
  ] as const) {
    test(`not understood: ${line}`, () => {
      assert.deepEqual(parseMessageLine(line), { reason: 'not-understood', line, problem });
    });
  }
});

describe('terminalText', () => {
  test('a compiler message as the compiler printed it', () => {
    const message = parseMessageLine(sample('warning')[0] ?? '');
    assert.match(terminalText(message) ?? '', /^In file included from .*\n.*warning: unused parameter/);
  });

  test("fracht's own message as fracht prints it", () => {
    assert.equal(
      terminalText(parseMessageLine(sample('link-error')[1] ?? '')),
      'error: Linking link failed (exit status: 1)\n',
    );
  });

  test('tool output as it is, a line that is not JSON as it is, the end of the build not at all', () => {
    assert.equal(
      terminalText(parseMessageLine('{"reason":"tool-output","package":"a","step":"s","text":"x\\n"}')),
      'x\n',
    );
    assert.equal(terminalText(parseMessageLine('Wrote something')), 'Wrote something\n');
    assert.equal(terminalText(parseMessageLine('{"reason":"build-finished","success":true}')), undefined);
  });
});
