import * as assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { frachtApi, openFixture, root, waitFor, waitForSnapshot, WITH_REAL_FRACHT } from './helpers';

type Samples = Partial<Record<'build' | 'test' | 'tidy', string[]>>;

// Which of the fake's samples it replays in the package; see test/fake-fracht/main.ts.
function replay(samples: Samples, directory = root()): void {
  writeFileSync(path.join(directory, 'fake-fracht.json'), JSON.stringify(samples));
}

function problems(relativePath: string, source?: string): vscode.Diagnostic[] {
  return vscode.languages
    .getDiagnostics(vscode.Uri.file(path.join(root(), relativePath)))
    .filter((d) => source === undefined || d.source === source);
}

function summary(relativePath: string, source: string): string[] {
  return problems(relativePath, source).map(
    (d) =>
      `${String(d.range.start.line + 1)}:${String(d.range.start.character + 1)} ${vscode.DiagnosticSeverity[d.severity]} ${d.message}`,
  );
}

async function settled(description: string, probe: () => string[], expected: string[]): Promise<void> {
  await waitFor(`${description}: ${JSON.stringify(expected)}, last ${JSON.stringify(probe())}`, () => {
    return JSON.stringify(probe()) === JSON.stringify(expected) || undefined;
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function processIds(text: string): { fracht: number; compiler: number } {
  const value: unknown = JSON.parse(text);
  if (
    typeof value === 'object' &&
    value !== null &&
    'fracht' in value &&
    typeof value.fracht === 'number' &&
    'compiler' in value &&
    typeof value.compiler === 'number'
  ) {
    return { fracht: value.fracht, compiler: value.compiler };
  }
  throw new Error(`not the process ids of the fake: ${text}`);
}

const HEADER = 'include/warn/warn.hpp';
const HEADER_WARNING = "8:33 Warning unused parameter 'unused'";
const MAIN_WARNING = "6:9 Warning unused variable 'x'";

suite("problems from fracht's JSON messages", () => {
  suiteSetup(async function () {
    if (WITH_REAL_FRACHT) {
      this.skip();
    }
    await waitForSnapshot(
      await frachtApi(),
      'fracht found, packages known and the server running',
      (s) => s.fracht?.kind === 'ready' && s.packages.length > 1 && s.server === 'running',
    );
    await openFixture('src/main.cpp');
  });

  teardown(() => {
    rmSync(path.join(root(), 'fake-fracht.json'), { force: true });
  });

  test('a build puts warnings in a source and a header into the Problems view, each once', async () => {
    replay({ build: ['warning'] });
    assert.equal(await vscode.commands.executeCommand('fracht.build'), 0);
    await settled('the warning in the header', () => summary(HEADER, 'fracht build'), [HEADER_WARNING]);
    await settled('the warning in the source', () => summary('src/main.cpp', 'fracht build'), [MAIN_WARNING]);
    assert.equal(problems(HEADER)[0]?.code, '-Wunused-parameter');
    assert.deepEqual(problems('src/main.cpp', 'fracht'), [], 'no problem matcher reads the terminal');
  });

  test('a second build with nothing to do keeps the warnings; a fixed one goes', async () => {
    replay({ build: ['warning-again'] });
    assert.equal(await vscode.commands.executeCommand('fracht.build'), 0);
    await settled('the warnings again', () => summary('src/main.cpp', 'fracht build'), [MAIN_WARNING]);
    replay({ build: ['warning-fixed'] });
    assert.equal(await vscode.commands.executeCommand('fracht.build'), 0);
    await settled('no warning in the source', () => summary('src/main.cpp', 'fracht build'), []);
    assert.deepEqual(summary(HEADER, 'fracht build'), [HEADER_WARNING]);
  });

  test('an error with notes: related information where they have a place; the task fails', async () => {
    replay({ build: ['template-error'] });
    assert.equal(await vscode.commands.executeCommand('fracht.build'), 1);
    const measure = 'include/shapes/measure.hpp';
    await settled('the error', () => summary(measure, 'fracht build'), [
      "7:18 Error no member named 'size' in 'Point'",
    ]);
    const related = problems(measure)[0]?.relatedInformation?.map(
      (r) => `${path.relative(root(), r.location.uri.fsPath)}:${String(r.location.range.start.line + 1)} ${r.message}`,
    );
    assert.deepEqual(related, [
      `${measure}:12 in instantiation of function template specialization 'shapes::size_of<Point>' requested here`,
      "src/main.cpp:9 in instantiation of function template specialization 'shapes::measure<Point>' requested here",
    ]);
    assert.deepEqual(summary(HEADER, 'fracht build'), [], 'the build replaced the set');
    const output = (await frachtApi()).snapshot().lastTaskOutput;
    const error = '\x1b[1;31merror:\x1b[0m';
    assert.ok(output.includes(`measure.hpp:7:18: ${error} no member named 'size' in 'Point'\r\n`), output);
    assert.ok(output.includes(`\r\n${error} Compiling shapes src/main.cpp failed (exit status: 1)\r\n`), output);
  });

  test("fracht's error in Fracht.toml is left to the language server; a link failure is no problem", async () => {
    replay({ build: ['manifest-error', 'link-error', 'missing-tests-directory'] });
    assert.equal(await vscode.commands.executeCommand('fracht.build'), 1);
    await settled('no build problems', () => summary('include/shapes/measure.hpp', 'fracht build'), []);
    assert.deepEqual(
      problems('Fracht.toml').filter((d) => d.message.includes('TOML parse error')),
      [],
      'not published while the language server serves Fracht.toml',
    );
    const output = (await frachtApi()).snapshot().lastTaskOutput;
    for (const shown of [
      'TOML parse error at line 2',
      'Undefined symbols for architecture arm64',
      'Linking link failed',
      'has no `tests/` directory',
    ]) {
      assert.ok(output.includes(shown), `the terminal shows ${shown}`);
    }
  });

  test('test builds with JSON messages; lint findings and build problems keep apart', async () => {
    replay({ build: ['warning'], test: ['test-no-run'], tidy: ['tidy'] });
    assert.equal(await vscode.commands.executeCommand('fracht.test'), 0);
    const output = (await frachtApi()).snapshot().lastTaskOutput;
    const build = output.indexOf('> fracht test --no-run --message-format json\x1b[0m\r\n');
    const run = output.indexOf('> fracht test\x1b[0m\r\n');
    assert.ok(build >= 0 && run > build && output.indexOf('all tests passed\r\n') > run, output);
    await settled('the warning in the test', () => summary('tests/smoke.cpp', 'fracht test'), [
      "2:9 Warning unused variable 'unused'",
    ]);
    assert.equal(await vscode.commands.executeCommand('fracht.lint'), 0);
    const findings = [
      "8:18 Warning 2 adjacent parameters of 'twice' of similar type ('int') are easily swapped by mistake",
      "8:33 Warning unused parameter 'unused'",
    ];
    await settled('the findings in the header', () => summary(HEADER, 'clang-tidy'), findings);
    assert.equal(await vscode.commands.executeCommand('fracht.build'), 0);
    await settled('the test warning gone after a build', () => summary('tests/smoke.cpp', 'fracht test'), []);
    assert.deepEqual(summary(HEADER, 'clang-tidy'), findings, 'a build leaves the lint findings');
    assert.deepEqual(summary('tests/smoke.cpp', 'clang-tidy'), ["2:9 Warning unused variable 'unused'"]);
  });

  test('a stopped build stops fracht and its compilers and removes no problem', async () => {
    replay({ build: ['slow'] });
    const pids = path.join(root(), 'build', 'fake-slow.json');
    rmSync(pids, { force: true });
    const task = (await vscode.tasks.fetchTasks({ type: 'fracht' })).find(
      (t) => t.name === `build (${path.basename(root())})`,
    );
    assert.ok(task !== undefined);
    const execution = await vscode.tasks.executeTask(task);
    const started = await waitFor('the processes', () => existsSync(pids) && readFileSync(pids, 'utf8'));
    const { fracht, compiler } = processIds(started);
    assert.ok(alive(fracht) && alive(compiler));
    execution.terminate();
    await waitFor('fracht and the compiler stopped', () => (!alive(fracht) && !alive(compiler)) || undefined);
    assert.deepEqual(summary(HEADER, 'fracht build'), [HEADER_WARNING]);
    assert.deepEqual(summary(HEADER, 'clang-tidy').length, 2);
  });

  test('clean clears the build problems, not the lint findings', async () => {
    assert.equal(await vscode.commands.executeCommand('fracht.clean'), 0);
    await settled('no build problems', () => summary(HEADER, 'fracht build'), []);
    assert.equal(summary(HEADER, 'clang-tidy').length, 2);
  });

  test('a package that is gone leaves no problems behind', async () => {
    const zip = path.join(root(), 'libs', 'zip');
    replay({ build: ['warning'] }, zip);
    await openFixture('libs/zip/src/zip.cpp');
    try {
      assert.equal(await vscode.commands.executeCommand('fracht.build'), 0);
      const zipHeader = vscode.Uri.file(path.join(zip, HEADER));
      await waitFor('the warning in zip', () => vscode.languages.getDiagnostics(zipHeader).length === 1 || undefined);
      const manifest = path.join(zip, 'Fracht.toml');
      const text = readFileSync(manifest, 'utf8');
      rmSync(manifest);
      try {
        await waitFor('no problems of zip', () => vscode.languages.getDiagnostics(zipHeader).length === 0 || undefined);
      } finally {
        writeFileSync(manifest, text);
      }
      await waitForSnapshot(await frachtApi(), 'zip again', (s) => s.packages.includes(zip));
    } finally {
      rmSync(path.join(zip, 'fake-fracht.json'), { force: true });
    }
  });
});
