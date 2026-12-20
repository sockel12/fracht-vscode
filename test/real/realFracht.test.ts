import * as assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findOnPath } from '../../src/core/discovery';
import { isExecutableFile } from '../../src/process';
import { frachtApi, root, waitFor, waitForSnapshot } from '../integration/helpers';

// Runs only with FRACHT_TEST_FRACHT: against a real fracht, in a package that `fracht new` made.
suite('a real fracht', () => {
  test('finds the package and writes its compile commands', async () => {
    const api = await frachtApi();
    const snapshot = await waitForSnapshot(
      api,
      'fracht found',
      (s) => s.fracht?.kind === 'ready' && s.packages.length > 0,
    );
    console.log(`fracht: ${JSON.stringify(snapshot.fracht)}, server: ${snapshot.server}`);
    assert.deepEqual(snapshot.packages, [root()]);
    await waitFor(
      'build/compile_commands.json',
      () => existsSync(path.join(root(), 'build', 'compile_commands.json')) || undefined,
      60_000,
    );
  });

  test('run builds and runs the program, found by fracht metadata', async () => {
    const exitCode: unknown = await vscode.commands.executeCommand('fracht.run');
    console.log(`fracht run exit code: ${String(exitCode)}`);
    assert.equal(exitCode, 0);
  });

  test('a build puts the compiler warning and error into the Problems view', async () => {
    const main = path.join(root(), 'src', 'main.cpp');
    writeFileSync(main, 'int unused(int x) { return 0; }\n\nint main() {\n  return y;\n}\n');
    const exitCode: unknown = await vscode.commands.executeCommand('fracht.build');
    console.log(`fracht build exit code: ${String(exitCode)}`);
    assert.notEqual(exitCode, 0);
    const problems = await waitFor('problems in src/main.cpp', () => {
      const found = vscode.languages.getDiagnostics(vscode.Uri.file(main)).filter((d) => d.source === 'fracht build');
      return found.length >= 2 ? found : undefined;
    });
    for (const problem of problems) {
      console.log(
        `problem: ${String(problem.range.start.line + 1)}:${String(problem.range.start.character + 1)} ${vscode.DiagnosticSeverity[problem.severity]} ${problem.message}`,
      );
    }
    assert.ok(problems.some((d) => d.severity === vscode.DiagnosticSeverity.Error && d.range.start.line === 3));
    assert.ok(problems.some((d) => d.severity === vscode.DiagnosticSeverity.Warning && d.range.start.line === 0));
    console.log(`status bar: ${String((await frachtApi()).snapshot().selectionStatus)}`);
  });

  test('lint findings and build problems keep apart', async function () {
    if (
      (process.env.CLANG_TIDY ?? '') === '' &&
      findOnPath('clang-tidy', process.env.PATH, isExecutableFile) === undefined
    ) {
      console.log('SKIPPED: no clang-tidy in CLANG_TIDY or PATH');
      this.skip();
    }
    const main = vscode.Uri.file(path.join(root(), 'src', 'main.cpp'));
    const exitCode: unknown = await vscode.commands.executeCommand('fracht.lint');
    console.log(`fracht tidy exit code: ${String(exitCode)}`);
    const findings = await waitFor('clang-tidy findings in src/main.cpp', () => {
      const found = vscode.languages.getDiagnostics(main).filter((d) => d.source === 'clang-tidy');
      return found.length > 0 ? found : undefined;
    });
    for (const finding of findings) {
      console.log(
        `finding: ${String(finding.range.start.line + 1)} ${JSON.stringify(finding.code)} ${finding.message}`,
      );
    }
    assert.ok(
      vscode.languages.getDiagnostics(main).some((d) => d.source === 'fracht build'),
      'the build problems are still there',
    );
  });

  test('a new source file gets into compile_commands.json by itself', async () => {
    writeFileSync(path.join(root(), 'src', 'extra.cpp'), 'int extra() { return 2; }\n');
    const file = path.join(root(), 'build', 'compile_commands.json');
    await waitFor(
      'extra.cpp in compile_commands.json',
      () => readFileSync(file, 'utf8').includes('extra.cpp') || undefined,
      60_000,
    );
  });
});
