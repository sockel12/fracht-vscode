import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { commandLine, LineBuffer, terminalLines } from '../../src/core/terminalOutput';

describe('terminalLines', () => {
  test('lines end in CR LF', () => {
    assert.equal(terminalLines('a\nb\r\n', false), 'a\r\nb\r\n');
  });

  test('the severity words of compilers, clang-tidy and fracht get color', () => {
    assert.equal(
      terminalLines("/w/src/main.cpp:6:9: warning: unused variable 'x' [-Wunused-variable]\n", true),
      "/w/src/main.cpp:6:9: \x1b[1;35mwarning:\x1b[0m unused variable 'x' [-Wunused-variable]\r\n",
    );
    assert.equal(terminalLines('/w/a.cpp:12: fatal error: x', true), '/w/a.cpp:12: \x1b[1;31mfatal error:\x1b[0m x');
    assert.equal(terminalLines('/w/a.cpp:1:2: note: here', true), '/w/a.cpp:1:2: \x1b[1;36mnote:\x1b[0m here');
    assert.equal(
      terminalLines('error: Linking link failed (exit status: 1)\n', true),
      '\x1b[1;31merror:\x1b[0m Linking link failed (exit status: 1)\r\n',
    );
  });

  test('nothing else does', () => {
    for (const line of [
      '   Compiling warn src/main.cpp',
      'In file included from /w/src/main.cpp:1:',
      '    6 |     int x; // error: here',
      'ld: symbol(s) not found for architecture arm64',
    ]) {
      assert.equal(terminalLines(line, true), line);
    }
  });
});

test('commandLine', () => {
  assert.equal(commandLine(['fracht', 'build'], false), '> fracht build\r\n');
  assert.equal(commandLine(['fracht', 'build'], true), '\x1b[2m> fracht build\x1b[0m\r\n');
});

test('LineBuffer keeps a part of a line until the rest arrives', () => {
  const buffer = new LineBuffer();
  assert.deepEqual(buffer.push('{"a":'), []);
  assert.deepEqual(buffer.push('1}\r\n{"b":2}\n{"c"'), ['{"a":1}', '{"b":2}']);
  assert.deepEqual(buffer.end(), ['{"c"']);
  assert.deepEqual(buffer.end(), []);
});
