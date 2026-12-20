import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import { COMPILER_MESSAGE_PATTERN, parseCompilerMessage } from '../../src/core/compilerMessages';

test('package.json carries the same pattern as the code', () => {
  const manifest: unknown = JSON.parse(readFileSync(path.join(__dirname, '../../../package.json'), 'utf8'));
  const text = JSON.stringify(manifest);
  assert.ok(text.includes(JSON.stringify(COMPILER_MESSAGE_PATTERN)), 'contributes.problemPatterns has the pattern');
});

describe('parseCompilerMessage', () => {
  // From Apple clang 21 on this machine, from fracht's tests and docs, and GCC 4.4 without a column.
  const samples: [string, ReturnType<typeof parseCompilerMessage>][] = [
    [
      "/home/you/hello/src/main.cpp:3:10: error: use of undeclared identifier 'y'",
      {
        file: '/home/you/hello/src/main.cpp',
        line: 3,
        column: 10,
        severity: 'error',
        message: "use of undeclared identifier 'y'",
      },
    ],
    [
      "/home/you/hello/src/main.cpp:1:11: warning: unused parameter 'x' [-Wunused-parameter]",
      {
        file: '/home/you/hello/src/main.cpp',
        line: 1,
        column: 11,
        severity: 'warning',
        message: "unused parameter 'x' [-Wunused-parameter]",
      },
    ],
    [
      '/home/you/hello/src/main.cpp:5:6: note: candidate function',
      { file: '/home/you/hello/src/main.cpp', line: 5, column: 6, severity: 'note', message: 'candidate function' },
    ],
    [
      "/home/you/hello/src/fatal.cpp:1:10: fatal error: 'missing.h' file not found",
      {
        file: '/home/you/hello/src/fatal.cpp',
        line: 1,
        column: 10,
        severity: 'error',
        message: "'missing.h' file not found",
      },
    ],
    [
      'src/a.cpp:1:11: error: code should be clang-formatted [-Wclang-format-violations]',
      {
        file: 'src/a.cpp',
        line: 1,
        column: 11,
        severity: 'error',
        message: 'code should be clang-formatted [-Wclang-format-violations]',
      },
    ],
    [
      'include/odd:name/a.hpp:3:1: warning: code should be clang-formatted [-Wclang-format-violations]',
      {
        file: 'include/odd:name/a.hpp',
        line: 3,
        column: 1,
        severity: 'warning',
        message: 'code should be clang-formatted [-Wclang-format-violations]',
      },
    ],
    [
      "/home/you/app/src/app.cpp:12: error: 'nullptr' was not declared in this scope",
      {
        file: '/home/you/app/src/app.cpp',
        line: 12,
        severity: 'error',
        message: "'nullptr' was not declared in this scope",
      },
    ],
    [
      '/home/you/app/src/app.cpp:7:3: warning: use nullptr [modernize-use-nullptr]',
      {
        file: '/home/you/app/src/app.cpp',
        line: 7,
        column: 3,
        severity: 'warning',
        message: 'use nullptr [modernize-use-nullptr]',
      },
    ],
  ];
  for (const [line, expected] of samples) {
    test(line, () => {
      assert.deepEqual(parseCompilerMessage(line), expected);
    });
  }

  for (const line of [
    '    3 |   return y;',
    '      |          ^',
    '1 warning and 2 errors generated.',
    'In file included from /home/you/hello/src/main.cpp:1:',
    "/home/you/hello/src/main.cpp: In function 'int main()':",
    'error: 1 of 2 test programs failed',
    'error: /home/you/app/Fracht.toml: TOML parse error at line 12, column 9',
    'ld: symbol(s) not found for architecture arm64',
    '   Compiling hello',
  ]) {
    test(`ignores ${JSON.stringify(line)}`, () => {
      assert.equal(parseCompilerMessage(line), undefined);
    });
  }
});
