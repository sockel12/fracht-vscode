import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { diagnosticsOf, openFixture, waitFor, WITH_EVEN_BETTER_TOML } from './helpers';

suite('next to Even Better TOML', () => {
  suiteSetup(function () {
    if (!WITH_EVEN_BETTER_TOML) {
      this.skip();
    }
  });

  test('Even Better TOML is active and reports a mistake in a plain TOML file', async () => {
    assert.ok(vscode.extensions.getExtension('tamasfe.even-better-toml'), 'Even Better TOML is installed');
    const document = await openFixture('other.toml');
    assert.equal(document.languageId, 'toml');
    await waitFor('a diagnostic from Even Better TOML', () => diagnosticsOf(document).length > 0 || undefined, 30_000);
  });

  test('the configuration of fracht stays fracht-toml', async () => {
    assert.equal((await openFixture('.fracht/config.toml')).languageId, 'fracht-toml');
  });

  test('a TOML mistake in Fracht.toml is reported by fracht alone', async () => {
    const document = await openFixture('Fracht.toml');
    assert.equal(document.languageId, 'fracht-toml');
    const editor = await vscode.window.showTextDocument(document);
    await editor.edit((edit) => {
      edit.insert(new vscode.Position(document.lineCount, 0), 'broken = \n');
    });
    await waitFor('the diagnostics of fracht', () => diagnosticsOf(document).length > 0 || undefined);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const sources = new Set(diagnosticsOf(document).map((d) => d.source));
    await vscode.commands.executeCommand('workbench.action.files.revert');
    assert.deepEqual([...sources], ['fracht']);
  });
});
