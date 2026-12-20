import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { diagnosticsOf, frachtApi, openFixture, waitFor, waitForSnapshot, WITH_REAL_FRACHT } from './helpers';

const EDITION_LINE = 4;

suite('language server', () => {
  test('finds fracht in PATH, checks its version and starts the server', async () => {
    const api = await frachtApi();
    const snapshot = await waitForSnapshot(api, 'the server runs', (s) => s.server === 'running');
    assert.equal(snapshot.fracht?.kind, 'ready');
    assert.equal(snapshot.fracht.source, 'path');
    assert.ok(
      !snapshot.messages.some((message) => message.includes('no program named fracht')),
      JSON.stringify(snapshot.messages),
    );
  });

  test('Fracht.toml gets the language fracht-toml and the diagnostics of fracht', async () => {
    const document = await openFixture('Fracht.toml');
    assert.equal(document.languageId, 'fracht-toml');
    const diagnostics = await waitFor('a diagnostic on the line of `edition`', () => {
      const found = diagnosticsOf(document).filter((d) => d.range.start.line === EDITION_LINE);
      return found.length > 0 ? found : undefined;
    });
    if (!WITH_REAL_FRACHT) {
      assert.equal(diagnostics[0]?.message, 'unknown key `edition` in [package]');
    }
  });

  test('serves the file by its path, whatever its language id', async () => {
    const reopened = await vscode.languages.setTextDocumentLanguage(await openFixture('Fracht.toml'), 'plaintext');
    assert.equal(reopened.languageId, 'plaintext');
    const editor = await vscode.window.showTextDocument(reopened);
    await editor.edit((edit) => {
      edit.insert(new vscode.Position(0, 0), '\n');
    });
    await waitFor(
      'a diagnostic on the line of `edition`, one lower',
      () => diagnosticsOf(reopened).some((d) => d.range.start.line === EDITION_LINE + 1) || undefined,
    );
    await vscode.commands.executeCommand('workbench.action.files.revert');
    await vscode.languages.setTextDocumentLanguage(reopened, 'fracht-toml');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('fracht: Restart Language Server checks fracht again and restarts the server', async () => {
    const api = await frachtApi();
    const before = api.snapshot().checks;
    await vscode.commands.executeCommand('fracht.restartLanguageServer');
    await waitForSnapshot(api, 'a new check and a running server', (s) => s.checks > before && s.server === 'running');
  });
});
