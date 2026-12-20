import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { writeFakeFracht } from '../fake-fracht/launcher';
import { frachtApi, SCRATCH, setFrachtPath, waitForSnapshot } from './helpers';

suite('the setting fracht.path', () => {
  teardown(async () => {
    await setFrachtPath(undefined);
    await waitForSnapshot(await frachtApi(), 'fracht from PATH again', (s) => s.server === 'running');
  });

  test('an old fracht stops the server and is reported once', async () => {
    const api = await frachtApi();
    const old = writeFakeFracht(path.join(SCRATCH, 'old'), { version: '0.3.0' });
    const before = api.snapshot().messages.length;
    await setFrachtPath(old);
    const snapshot = await waitForSnapshot(
      api,
      'too old',
      (s) => s.fracht?.kind === 'too-old' && s.server === 'stopped',
    );
    const checks = snapshot.checks;
    await setFrachtPath(`${old} `);
    const again = await waitForSnapshot(api, 'checked again', (s) => s.checks > checks);
    assert.equal(again.fracht?.kind, 'too-old');
    assert.deepEqual(again.messages.slice(before), [
      `fracht 0.3.0 (${old}) is too old for this extension, which needs fracht 0.4.0 or newer. Update fracht, or set fracht.path to a newer one.`,
    ]);
  });

  test('a path where nothing is says so', async () => {
    const api = await frachtApi();
    const missing = path.join(SCRATCH, 'nothing', 'fracht');
    await setFrachtPath(missing);
    const snapshot = await waitForSnapshot(api, 'not found', (s) => s.fracht?.kind === 'not-found');
    assert.match(
      snapshot.messages.at(-1) ?? '',
      /^fracht was not found at .*nothing\/fracht, which the setting fracht\.path names\./,
    );
  });

  test('a server that keeps crashing is given up with one message', async () => {
    const api = await frachtApi();
    const crashing = writeFakeFracht(path.join(SCRATCH, 'crashing'), { lsp: 'crash' });
    const before = api.snapshot().messages.length;
    await setFrachtPath(crashing);
    await waitForSnapshot(api, 'given up', (s) => s.server === 'gave-up', 40_000);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const messages = api.snapshot().messages.slice(before);
    assert.equal(messages.length, 1, JSON.stringify(messages));
    assert.match(messages[0] ?? '', /stopped 5 times within 3 minutes and is not started again/);
  });
});
