import * as assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  calls,
  frachtApi,
  root,
  setFrachtPath,
  sleep,
  SCRATCH,
  waitFor,
  waitForSnapshot,
} from '../integration/helpers';

suite('a workspace whose only manifest lies at depth three', () => {
  teardown(async () => {
    await setFrachtPath(undefined);
  });

  test('is not a fracht project: the extension stays quiet', async () => {
    await sleep(2000);
    assert.equal(vscode.extensions.getExtension('sockel12.fracht')?.isActive, false, 'not activated by the workspace');

    const api = await frachtApi();
    const snapshot = await waitForSnapshot(api, 'fracht found', (s) => s.fracht?.kind === 'ready');
    await sleep(1500);
    assert.deepEqual(snapshot.packages, []);
    assert.deepEqual(api.snapshot().packages, []);
    assert.equal(api.snapshot().currentPackage, undefined);
    assert.ok(!api.snapshot().selectionStatus, 'no status bar entry');
    assert.equal(api.snapshot().compileCommandsRuns, 0);
    assert.deepEqual(
      calls().filter((call) => call.args[0] === 'compdb'),
      [],
    );
  });

  test('says nothing about a missing fracht until a package exists, then does', async () => {
    const api = await frachtApi();
    await setFrachtPath(path.join(SCRATCH, 'nothing', 'fracht'));
    await waitForSnapshot(api, 'not found', (s) => s.fracht?.kind === 'not-found');
    await sleep(1000);
    assert.deepEqual(api.snapshot().messages, []);

    const manifest = path.join(root(), 'Fracht.toml');
    writeFileSync(manifest, '[package]\nname = "top"\nversion = "0.1.0"\n');
    await waitForSnapshot(api, 'the folder is a project now', (s) => s.packages.includes(root()));
    await waitForSnapshot(api, 'the message', (s) => s.messages.length === 1);
    assert.deepEqual(api.snapshot().packages, [root(), path.join(root(), 'a', 'b', 'c')]);

    rmSync(manifest);
    await waitFor('no package again', async () =>
      (await frachtApi()).snapshot().packages.length === 0 ? true : undefined,
    );
  });
});
