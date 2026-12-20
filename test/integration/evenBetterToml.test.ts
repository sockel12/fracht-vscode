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

  // The other arrangement, for the owner's choice: what a user gets with files.associations.
  test('with files.associations Fracht.toml → toml: both servers report, Even Better TOML highlights and formats', async () => {
    const files = vscode.workspace.getConfiguration('files');
    await files.update('associations', { 'Fracht.toml': 'toml' }, vscode.ConfigurationTarget.Workspace);
    try {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      const document = await openFixture('Fracht.toml');
      await waitFor('the language toml', () => document.languageId === 'toml' || undefined);
      const editor = await vscode.window.showTextDocument(document);
      await editor.edit((edit) => {
        edit.insert(new vscode.Position(document.lineCount, 0), 'spaced   =    1\nbroken = \n');
      });
      const sources = await waitFor(
        'diagnostics from fracht and from Even Better TOML',
        () => {
          const found = new Set(diagnosticsOf(document).map((d) => d.source));
          return found.has('fracht') && found.size > 1 ? found : undefined;
        },
        30_000,
      );
      assert.ok(sources.has('fracht'));
      const edits: unknown = await vscode.commands.executeCommand(
        'vscode.executeFormatDocumentProvider',
        document.uri,
        { tabSize: 2, insertSpaces: true },
      );
      assert.ok(Array.isArray(edits) && edits.length > 0, 'Even Better TOML offers formatting');
      const tokens: unknown = await vscode.commands.executeCommand('_workbench.captureSyntaxTokens', document.uri);
      assert.ok(Array.isArray(tokens) && JSON.stringify(tokens).includes('source.toml'), 'highlighted as source.toml');
      await vscode.commands.executeCommand('workbench.action.files.revert');
    } finally {
      await files.update('associations', undefined, vscode.ConfigurationTarget.Workspace);
    }
  });
});
