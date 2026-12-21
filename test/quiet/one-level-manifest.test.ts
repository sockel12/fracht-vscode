import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { calls, frachtApi, root, waitFor, waitForCall, waitForSnapshot } from '../integration/helpers';

suite('a workspace whose manifest lies one level below the folder', () => {
  test('is a fracht project: the extension activates and works as before', async () => {
    await waitFor('the extension is activated by the workspace', () =>
      vscode.extensions.getExtension('sockel12.fracht')?.isActive ? true : undefined,
    );
    const api = await frachtApi();
    const app = path.join(root(), 'app');
    const snapshot = await waitForSnapshot(
      api,
      'the package',
      (s) => s.packages.length > 0 && s.selectionStatus !== '',
    );
    assert.deepEqual(snapshot.packages, [app]);
    assert.match(snapshot.selectionStatus ?? '', /^\$\(tools\) dev$/);
    await waitForCall('compdb in the package', (call) => call.args[0] === 'compdb' && call.cwd === app);
    assert.ok(calls().length > 0);
  });
});
