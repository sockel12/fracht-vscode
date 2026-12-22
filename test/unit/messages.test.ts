import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { FrachtStatus } from '../../src/core/discovery';
import {
  serverGaveUpMessage,
  serverStartFailedMessage,
  statusMessage,
  workspaceNeedsNewerFrachtMessage,
} from '../../src/core/messages';

const v = (major: number, minor: number, patch: number) => ({ major, minor, patch, preRelease: [] });

describe('statusMessage', () => {
  test('nothing when fracht is ready', () => {
    assert.equal(
      statusMessage({ kind: 'ready', program: '/bin/fracht', source: 'path', version: v(0, 4, 0) }),
      undefined,
    );
  });

  test('not in PATH links the installation and the setting', () => {
    const message = statusMessage({ kind: 'not-found', source: 'path' });
    assert.equal(
      message?.text,
      'fracht was not found: no program named fracht is in PATH. Install fracht 0.4.0 or newer, or set fracht.path to the fracht program.',
    );
    assert.deepEqual(message.actions, ['installation', 'open-setting']);
    assert.equal(message.severity, 'error');
  });

  test('not at the path of the setting names the path', () => {
    const message = statusMessage({ kind: 'not-found', source: 'setting', program: '/opt/fracht' });
    assert.match(message?.text ?? '', /^fracht was not found at \/opt\/fracht, which the setting fracht\.path names\./);
  });

  test('too old names the version found and the one needed', () => {
    const message = statusMessage({
      kind: 'too-old',
      program: '/opt/homebrew/bin/fracht',
      source: 'path',
      version: v(0, 3, 0),
    });
    assert.equal(
      message?.text,
      'fracht 0.3.0 (/opt/homebrew/bin/fracht) is too old for this extension, which needs fracht 0.4.0 or newer. Update fracht, or set fracht.path to a newer one.',
    );
    assert.deepEqual(message.actions, ['installation', 'open-setting']);
  });

  test('every problem has a message that says what to do and no stack trace', () => {
    const problems: FrachtStatus[] = [
      { kind: 'setting-invalid', value: 'bin/fracht', reason: 'it is not an absolute path' },
      { kind: 'not-found', source: 'path' },
      { kind: 'not-found', source: 'setting', program: '/x/fracht' },
      { kind: 'cannot-run', program: '/x/fracht', source: 'setting', reason: 'permission denied (EACCES)' },
      { kind: 'failed', program: '/x/fracht', source: 'path', ending: 'exited with code 2', stderr: '' },
      { kind: 'unrecognized', program: '/x/fracht', source: 'setting', output: 'hello' },
      { kind: 'too-old', program: '/x/fracht', source: 'path', version: v(0, 1, 0) },
    ];
    for (const problem of problems) {
      const message = statusMessage(problem);
      assert.ok(message, problem.kind);
      assert.doesNotMatch(message.text, /\n|\bat .+:\d+:\d+/);
      assert.ok(message.actions.length > 0, problem.kind);
      assert.match(message.text, /\. [A-Z].*\.$/, `${problem.kind}: a second sentence says what to do`);
    }
  });

  test('a failed --version shows the command as typed', () => {
    const message = statusMessage({
      kind: 'failed',
      program: '/my tools/fracht',
      source: 'path',
      ending: 'exited with code 2',
      stderr: '',
    });
    assert.equal(
      message?.text,
      "`'/my tools/fracht' --version` exited with code 2. Its output is in the output channel fracht.",
    );
  });
});

test('the crash-loop message says how often and what to do', () => {
  const message = serverGaveUpMessage(5, 3);
  assert.match(message.text, /stopped 5 times within 3 minutes and is not started again/);
  assert.deepEqual(message.actions, ['show-output', 'restart-server']);
});

test('the start failure names the command and the reason', () => {
  assert.match(
    serverStartFailedMessage('/x/fracht', 'spawn EACCES').text,
    /\(`\/x\/fracht lsp`\) could not be started: spawn EACCES\./,
  );
});

test('the workspace message names the needed version and the version found', () => {
  const message = workspaceNeedsNewerFrachtMessage(v(0, 5, 0), '/usr/bin/fracht');
  assert.equal(
    message.text,
    'This folder uses a fracht workspace, which needs fracht 0.6.0 or newer. fracht 0.5.0 (/usr/bin/fracht) was found, which cannot read the Fracht.toml of a workspace. Update fracht, or set fracht.path to a newer one.',
  );
  assert.deepEqual(message.actions, ['installation', 'open-setting']);
  assert.equal(message.severity, 'warning');
});
