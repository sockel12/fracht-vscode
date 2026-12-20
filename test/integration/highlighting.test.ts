import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { WORKSPACE } from './helpers';

interface Token {
  readonly c: string;
  readonly t: string;
}

function isToken(value: unknown): value is Token {
  return (
    typeof value === 'object' &&
    value !== null &&
    'c' in value &&
    typeof value.c === 'string' &&
    't' in value &&
    typeof value.t === 'string'
  );
}

suite('highlighting', () => {
  test('Fracht.toml is highlighted by the grammar of the extension', async function () {
    const commands = await vscode.commands.getCommands();
    // An internal command of VS Code, the one its own grammar tests use.
    if (!commands.includes('_workbench.captureSyntaxTokens')) {
      this.skip();
    }
    const result: unknown = await vscode.commands.executeCommand(
      '_workbench.captureSyntaxTokens',
      vscode.Uri.file(path.join(WORKSPACE, 'Fracht.toml')),
    );
    assert.ok(Array.isArray(result));
    const tokens = result.filter(isToken);
    const scopeOf = (text: string): string => tokens.find((token) => token.c === text)?.t ?? `no token ${text}`;
    assert.match(scopeOf('package'), /^source\.fracht-toml meta\.table\.toml entity\.name\.tag\.table\.toml$/);
    assert.match(scopeOf('name'), /support\.type\.property-name\.toml/);
    assert.match(scopeOf('hello'), /string\.quoted\.double\.basic\.line\.toml/);
    assert.match(scopeOf('42'), /constant\.numeric\.integer\.toml/);
    assert.match(scopeOf('1.5e3'), /constant\.numeric\.float\.toml/);
    assert.match(scopeOf('true'), /constant\.language\.boolean\.toml/);
    assert.match(scopeOf('#'), /comment\.line\.number-sign\.toml punctuation\.definition\.comment\.toml/);
  });
});
