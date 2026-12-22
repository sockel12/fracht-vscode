import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { describeCommand } from './core/command';
import { debugConfiguration, foreignTargetMessage } from './core/debugging';
import { metadataArgs, readTaskDefinition, testBuildStep } from './core/frachtCommands';
import { filterRuns } from './core/googletestFilter';
import { allCases, fullName, isDisabled, type TestCase, type TestList } from './core/googletestList';
import { GoogletestStream, parseResultJson, type CaseResult, type Finding } from './core/googletestResults';
import type { Metadata, TestProgram } from './core/metadata';
import { packageOf } from './core/packages';
import { readMetadataResult } from './core/programs';
import {
  cannotRunMessage,
  describeExit,
  exitedNormally,
  failedOutsideTestsMessage,
  interruptedMessage,
  isForeignProgram,
  programFailedMessage,
  ranThroughShell,
  stoppedBuildMessage,
  testBuildFailedMessage,
  UNTRUSTED_TESTS,
} from './core/testMessages';
import { chooseCases, parseTestId, testId, type ProgramChoice, type TestNode } from './core/testNodes';
import type { Notifier } from './notifier';
import type { PackageIndex } from './packageIndex';
import { runCommand } from './process';
import type { RunEnvironments } from './runEnvironments';
import { chooseInstalledDebugger, currentPlatform } from './runAndDebug';
import type { SelectionStore } from './selectionStore';
import { executeAndWait, type FrachtTasks } from './tasks';
import { fileStart, listTests, readAndRemove, scratchFile, startTestProgram, type ProgramEnd } from './testPrograms';

const METADATA_TIMEOUT_MILLISECONDS = 30_000;
const RELOAD_DELAY_MILLISECONDS = 300;
const KEPT_RECORDS = 20;
// Marks the debug sessions of a test run, to find their end.
const SESSION_MARKER = 'frachtTestRun';

type BuildOutcome = 'built' | 'failed' | 'stopped';

interface PackageState {
  readonly metadata?: Metadata;
  readonly error?: string;
}

// The tests a built test program has, for the file it had when it was asked.
interface Listing {
  readonly mtimeMs: number;
  readonly list?: TestList;
  readonly error?: string;
}

export interface RecordedMessage {
  readonly text: string;
  readonly file?: string;
  readonly line?: number;
  readonly expected?: string;
  readonly actual?: string;
}

export interface RecordedEvent {
  readonly id: string;
  readonly state: 'enqueued' | 'started' | 'passed' | 'failed' | 'errored' | 'skipped';
  readonly duration?: number;
  readonly messages?: readonly RecordedMessage[];
}

export interface TestRunRecord {
  readonly profile: 'run' | 'debug';
  readonly events: readonly RecordedEvent[];
  readonly output: string;
  readonly ended: boolean;
}

export interface TestItemSnapshot {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly file?: string;
  readonly line?: number;
  readonly error?: string;
  readonly canResolveChildren: boolean;
  readonly children: readonly TestItemSnapshot[];
}

// What the integration tests use; it drives the same handlers as the Testing view.
export interface TestsApi {
  resolve(id?: string): Promise<void>;
  refresh(): Promise<void>;
  tree(): TestItemSnapshot[];
  runs(): TestRunRecord[];
  // Back to the state before the Testing view was first shown: nothing loaded, nothing reloaded
  // in the background.
  forget(): void;
  hasRunProfiles(): boolean;
  run(
    ids: readonly string[],
    profile: 'run' | 'debug',
    excluded?: readonly string[],
  ): { readonly done: Promise<TestRunRecord>; cancel(): void };
}

class RunRecorder {
  private readonly events: RecordedEvent[] = [];
  private output = '';
  private ended = false;

  constructor(
    readonly run: vscode.TestRun,
    private readonly profile: 'run' | 'debug',
  ) {}

  get record(): TestRunRecord {
    return { profile: this.profile, events: [...this.events], output: this.output, ended: this.ended };
  }

  enqueued(item: vscode.TestItem): void {
    this.run.enqueued(item);
    this.events.push({ id: item.id, state: 'enqueued' });
  }

  started(item: vscode.TestItem): void {
    this.run.started(item);
    this.events.push({ id: item.id, state: 'started' });
  }

  passed(item: vscode.TestItem, duration?: number): void {
    this.run.passed(item, duration);
    this.events.push({ id: item.id, state: 'passed', ...(duration === undefined ? {} : { duration }) });
  }

  skipped(item: vscode.TestItem): void {
    this.run.skipped(item);
    this.events.push({ id: item.id, state: 'skipped' });
  }

  failed(item: vscode.TestItem, messages: readonly vscode.TestMessage[], duration?: number): void {
    this.run.failed(item, [...messages], duration);
    this.events.push({
      id: item.id,
      state: 'failed',
      messages: messages.map(recorded),
      ...(duration === undefined ? {} : { duration }),
    });
  }

  errored(item: vscode.TestItem, text: string): void {
    const message = new vscode.TestMessage(text);
    this.run.errored(item, message);
    this.events.push({ id: item.id, state: 'errored', messages: [recorded(message)] });
  }

  print(line: string, item?: vscode.TestItem): void {
    this.run.appendOutput(`${line}\r\n`, undefined, item);
    this.output += `${line}\n`;
  }

  end(): void {
    this.run.end();
    this.ended = true;
  }
}

function recorded(message: vscode.TestMessage): RecordedMessage {
  const location = message.location;
  return {
    text: typeof message.message === 'string' ? message.message : message.message.value,
    ...(location === undefined ? {} : { file: location.uri.fsPath, line: location.range.start.line }),
    ...(message.expectedOutput === undefined ? {} : { expected: message.expectedOutput }),
    ...(message.actualOutput === undefined ? {} : { actual: message.actualOutput }),
  };
}

function testMessage(finding: Finding, directory: string): vscode.TestMessage {
  const message =
    finding.expected !== undefined && finding.actual !== undefined
      ? vscode.TestMessage.diff(finding.message, finding.expected, finding.actual)
      : new vscode.TestMessage(finding.message);
  if (finding.file !== undefined && finding.line !== undefined) {
    message.location = new vscode.Location(
      vscode.Uri.file(path.resolve(directory, finding.file)),
      new vscode.Position(finding.line - 1, 0),
    );
  }
  return message;
}

// A token's state can change while a run awaits; a call keeps TypeScript from assuming it did not.
function isCancelled(token: vscode.CancellationToken): boolean {
  return token.isCancellationRequested;
}

function padded(index: number): string {
  return String(index).padStart(6, '0');
}

// The Testing view: the test programs of each package from `fracht metadata`, and the suites and
// tests of a googletest program from the program itself.
export class TestExplorer implements vscode.Disposable {
  private readonly controller: vscode.TestController;
  private readonly disposables: { dispose(): unknown }[] = [];
  private readonly states = new Map<string, PackageState>();
  private readonly listings = new Map<string, Listing>();
  private readonly buildErrors = new Map<string, string>();
  private readonly builds = new Map<string, Promise<BuildOutcome>>();
  private readonly reloads = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly items = new Map<string, vscode.TestItem>();
  private readonly records: RunRecorder[] = [];
  private readonly scratch: string;
  private readonly platform = currentPlatform();
  private profiles: { run: vscode.TestRunProfile; debug: vscode.TestRunProfile } | undefined;
  private knownPackages: readonly string[] = [];
  private loaded = false;
  private disposed = false;

  constructor(
    private readonly log: vscode.LogOutputChannel,
    private readonly notifier: Notifier,
    private readonly program: () => string | undefined,
    private readonly packages: PackageIndex,
    private readonly selections: SelectionStore,
    private readonly tasks: FrachtTasks,
    private readonly environments: RunEnvironments,
  ) {
    this.controller = vscode.tests.createTestController('fracht', 'fracht');
    this.controller.resolveHandler = (item) => this.resolve(item);
    this.controller.refreshHandler = (token) => this.refresh(token);
    this.scratch = mkdtempSync(path.join(os.tmpdir(), 'fracht-vscode-tests-'));
    const testFiles = vscode.workspace.createFileSystemWatcher('**/tests/**', false, true, false);
    this.disposables.push(
      this.controller,
      testFiles,
      testFiles.onDidCreate((uri) => {
        this.scheduleFor(uri.fsPath);
      }),
      testFiles.onDidDelete((uri) => {
        this.scheduleFor(uri.fsPath);
      }),
      packages.onDidChange(() => {
        this.packagesChanged();
      }),
      packages.onDidChangeManifest((uri) => {
        this.schedule(path.dirname(uri.fsPath));
      }),
      selections.onDidChange((directory) => {
        this.schedule(directory);
      }),
      vscode.tasks.onDidEndTask((event) => {
        this.taskEnded(event.execution.task);
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        this.trustChanged();
      }),
    );
    this.trustChanged();
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.reloads.values()) {
      clearTimeout(timer);
    }
    this.profiles?.run.dispose();
    this.profiles?.debug.dispose();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    rmSync(this.scratch, { recursive: true, force: true });
  }

  readonly api: TestsApi = {
    resolve: async (id) => {
      await this.resolve(id === undefined ? undefined : this.items.get(id));
    },
    refresh: () => this.refresh(new vscode.CancellationTokenSource().token),
    tree: () => [...this.controller.items].map(([, item]) => snapshot(item)),
    runs: () => this.records.map((recorder) => recorder.record),
    forget: () => {
      this.loaded = false;
      for (const timer of this.reloads.values()) {
        clearTimeout(timer);
      }
      this.reloads.clear();
      this.states.clear();
      this.listings.clear();
      this.sync();
    },
    hasRunProfiles: () => this.profiles !== undefined,
    run: (ids, profile, excluded = []) => {
      const source = new vscode.CancellationTokenSource();
      const chosen = this.profiles?.[profile];
      const pick = (list: readonly string[]): vscode.TestItem[] =>
        list.map((id) => this.items.get(id)).filter((item): item is vscode.TestItem => item !== undefined);
      const done =
        chosen === undefined
          ? Promise.reject(new Error('there are no run profiles: the workspace is not trusted'))
          : this.runTests(new vscode.TestRunRequest(pick(ids), pick(excluded), chosen), source.token, profile);
      return {
        done,
        cancel: () => {
          source.cancel();
        },
      };
    },
  };

  // fracht was found, or changed.
  frachtChanged(): void {
    if (this.loaded) {
      void this.load(false);
    }
  }

  private isDisposed(): boolean {
    return this.disposed;
  }

  private trustChanged(): void {
    if (!vscode.workspace.isTrusted) {
      const item = this.controller.createTestItem('untrusted', 'fracht tests');
      item.error = UNTRUSTED_TESTS;
      this.controller.items.replace([item]);
      return;
    }
    this.controller.items.replace([]);
    this.profiles ??= {
      run: this.controller.createRunProfile(
        'Run',
        vscode.TestRunProfileKind.Run,
        (request, token) => this.runTests(request, token, 'run').then(() => undefined),
        true,
      ),
      debug: this.controller.createRunProfile(
        'Debug',
        vscode.TestRunProfileKind.Debug,
        (request, token) => this.runTests(request, token, 'debug').then(() => undefined),
        true,
      ),
    };
    if (this.loaded) {
      void this.load(false);
    }
  }

  private async resolve(item: vscode.TestItem | undefined): Promise<void> {
    if (item === undefined) {
      await this.load(false);
      return;
    }
    const node = parseTestId(item.id);
    if (node?.kind === 'program') {
      await this.resolveProgram(item, node.directory, node.program);
    }
  }

  // Reads the metadata of every package, and lists the tests of the test programs that are built.
  private async load(force: boolean): Promise<void> {
    this.loaded = true;
    if (!vscode.workspace.isTrusted || this.program() === undefined) {
      return;
    }
    this.knownPackages = this.packages.packages;
    for (const directory of [...this.states.keys()]) {
      if (!this.knownPackages.includes(directory)) {
        this.states.delete(directory);
      }
    }
    await Promise.all(this.knownPackages.map((directory) => this.loadPackage(directory, force)));
    this.sync();
  }

  private async loadPackage(directory: string, force: boolean): Promise<void> {
    const program = this.program();
    if (program === undefined || this.disposed) {
      return;
    }
    const selection = this.selections.get(directory);
    const command = { program, args: metadataArgs(selection) };
    const outcome = readMetadataResult(directory, await runCommand(command, METADATA_TIMEOUT_MILLISECONDS, directory));
    if (this.isDisposed() || !this.packages.packages.includes(directory)) {
      return;
    }
    if (!outcome.ok) {
      this.log.warn(outcome.message);
      this.states.set(directory, { error: outcome.message });
      return;
    }
    this.states.set(directory, { metadata: outcome.metadata });
    for (const test of outcome.metadata.tests) {
      if (test.googletest) {
        await this.relist(test, directory, selection.target, force);
      }
    }
  }

  private async relist(test: TestProgram, directory: string, target: string | undefined, force: boolean) {
    let mtimeMs: number;
    try {
      mtimeMs = statSync(test.path).mtimeMs;
    } catch {
      this.listings.delete(test.path);
      return;
    }
    if (!force && this.listings.get(test.path)?.mtimeMs === mtimeMs) {
      return;
    }
    this.log.info(`Listing the tests of ${test.path}`);
    const outcome = await listTests(
      test.path,
      directory,
      this.scratch,
      target,
      this.states.get(directory)?.metadata?.runEnvironment,
    );
    if (!outcome.ok) {
      this.log.warn(outcome.message);
    }
    this.listings.set(test.path, outcome.ok ? { mtimeMs, list: outcome.list } : { mtimeMs, error: outcome.message });
  }

  private schedule(directory: string): void {
    if (!this.loaded || !this.packages.packages.includes(directory)) {
      return;
    }
    clearTimeout(this.reloads.get(directory));
    this.reloads.set(
      directory,
      setTimeout(() => {
        this.reloads.delete(directory);
        void this.loadPackage(directory, false).then(() => {
          this.sync();
        });
      }, RELOAD_DELAY_MILLISECONDS),
    );
  }

  private scheduleFor(file: string): void {
    const directory = packageOf(file, this.packages.packages);
    if (directory !== undefined) {
      this.schedule(directory);
    }
  }

  private packagesChanged(): void {
    if (this.packages.packages.join('\n') !== this.knownPackages.join('\n') && this.loaded) {
      void this.load(false);
    }
  }

  // A build or test task may have built the test programs anew; the tests they have may differ.
  // What the metadata says does not change with a build.
  private taskEnded(task: vscode.Task): void {
    const command = task.definition.type === 'fracht' ? readTaskDefinition(task.definition)?.command : undefined;
    if (!this.loaded || (command !== 'build' && command !== 'test')) {
      return;
    }
    void Promise.all(
      [...this.states].map(async ([directory, state]) => {
        const target = this.selections.get(directory).target;
        for (const test of state.metadata?.tests ?? []) {
          if (test.googletest && this.listings.has(test.path)) {
            await this.relist(test, directory, target, false);
          }
        }
      }),
    ).then(() => {
      this.sync();
    });
  }

  private async resolveProgram(item: vscode.TestItem, directory: string, name: string): Promise<void> {
    const test = this.states.get(directory)?.metadata?.tests.find((candidate) => candidate.name === name);
    if (test === undefined || !test.googletest || !vscode.workspace.isTrusted) {
      return;
    }
    item.busy = true;
    try {
      if (!existsSync(test.path) && (await this.build(directory)) !== 'built') {
        return;
      }
      await this.loadPackage(directory, false);
    } finally {
      item.busy = false;
      this.sync();
    }
  }

  // Builds every test program of the package, as a task whose problems go to the Problems view.
  // A build that runs already is waited for.
  private build(directory: string, token?: vscode.CancellationToken): Promise<BuildOutcome> {
    const running = this.builds.get(directory);
    if (running !== undefined) {
      return running;
    }
    const program = this.program();
    if (program === undefined) {
      return Promise.resolve('failed');
    }
    const several = this.packages.packages.length > 1;
    const name = several ? `build tests (${path.basename(directory)})` : 'build tests';
    const task = this.tasks.createSteps(
      program,
      name,
      directory,
      [testBuildStep(this.selections.get(directory))],
      true,
    );
    const build = executeAndWait(task, token)
      .then((exitCode): BuildOutcome => {
        if (token?.isCancellationRequested === true) {
          return 'stopped';
        }
        if (exitCode === 0) {
          this.buildErrors.delete(directory);
          return 'built';
        }
        const packageName = this.states.get(directory)?.metadata?.package.name ?? path.basename(directory);
        this.buildErrors.set(directory, testBuildFailedMessage(packageName));
        return 'failed';
      })
      .finally(() => {
        this.builds.delete(directory);
      });
    this.builds.set(directory, build);
    return build;
  }

  private async refresh(token: vscode.CancellationToken): Promise<void> {
    this.loaded = true;
    if (!vscode.workspace.isTrusted || this.program() === undefined) {
      return;
    }
    for (const directory of this.packages.packages) {
      if ((await this.build(directory, token)) === 'stopped') {
        return;
      }
    }
    await this.load(true);
  }

  private item(node: TestNode, label: string, uri: vscode.Uri | undefined): vscode.TestItem {
    const id = testId(node);
    const existing = this.items.get(id);
    const item =
      existing !== undefined && existing.uri?.toString() === uri?.toString()
        ? existing
        : this.controller.createTestItem(id, label, uri);
    item.label = label;
    item.description = '';
    item.error = undefined;
    item.range = undefined;
    item.canResolveChildren = false;
    return item;
  }

  private sync(): void {
    if (this.disposed || !vscode.workspace.isTrusted) {
      return;
    }
    const several = this.packages.packages.length > 1;
    const roots: vscode.TestItem[] = [];
    this.packages.packages.forEach((directory, index) => {
      const state = this.states.get(directory);
      const manifest = vscode.Uri.file(path.join(directory, 'Fracht.toml'));
      const label = state?.metadata?.package.name ?? path.basename(directory);
      if (state?.error !== undefined) {
        const item = this.item({ kind: 'package', directory }, label, manifest);
        item.error = state.error;
        item.children.replace([]);
        roots.push(item);
        return;
      }
      const metadata = state?.metadata;
      if (metadata === undefined || metadata.tests.length === 0) {
        return;
      }
      const programs = metadata.tests.map((test, order) => this.programItem(directory, test, order));
      if (several) {
        const item = this.item({ kind: 'package', directory }, label, manifest);
        item.description = vscode.workspace.asRelativePath(directory);
        item.sortText = padded(index);
        item.children.replace(programs);
        roots.push(item);
      } else {
        roots.push(...programs);
      }
    });
    this.controller.items.replace(roots);
    this.items.clear();
    const index = (item: vscode.TestItem): void => {
      this.items.set(item.id, item);
      item.children.forEach(index);
    };
    this.controller.items.forEach(index);
  }

  private programItem(directory: string, test: TestProgram, order: number): vscode.TestItem {
    const [first] = test.sources;
    const item = this.item(
      { kind: 'program', directory, program: test.name },
      test.name,
      first === undefined ? undefined : vscode.Uri.file(path.resolve(directory, first)),
    );
    item.sortText = padded(order);
    if (!test.googletest) {
      item.description = 'one test';
      item.children.replace([]);
      return item;
    }
    const listing = this.listings.get(test.path);
    if (listing?.list === undefined) {
      item.canResolveChildren = true;
      item.error = listing?.error ?? (existsSync(test.path) ? undefined : this.buildErrors.get(directory));
      item.children.replace([]);
      return item;
    }
    item.children.replace(
      listing.list.map((suite, index) => {
        const file = suite.cases.find((test) => test.file !== undefined)?.file;
        const suiteItem = this.item(
          { kind: 'suite', directory, program: test.name, suite: suite.name },
          suite.name,
          file === undefined ? undefined : vscode.Uri.file(file),
        );
        suiteItem.sortText = padded(index);
        if (suite.typeParam !== undefined) {
          suiteItem.description = `TypeParam = ${suite.typeParam}`;
        }
        suiteItem.children.replace(
          suite.cases.map((testCase, caseIndex) => this.caseItem(directory, test.name, testCase, caseIndex)),
        );
        return suiteItem;
      }),
    );
    return item;
  }

  private caseItem(directory: string, program: string, test: TestCase, index: number): vscode.TestItem {
    const item = this.item(
      { kind: 'case', directory, program, suite: test.suite, name: test.name },
      test.name,
      test.file === undefined ? undefined : vscode.Uri.file(test.file),
    );
    item.sortText = padded(index);
    if (test.line !== undefined) {
      item.range = new vscode.Range(test.line - 1, 0, test.line - 1, 0);
    }
    const notes = [
      ...(test.valueParam === undefined ? [] : [`GetParam() = ${test.valueParam}`]),
      ...(isDisabled(test) ? ['disabled'] : []),
    ];
    if (notes.length > 0) {
      item.description = notes.join(', ');
    }
    return item;
  }

  private ready(): string | undefined {
    if (!vscode.workspace.isTrusted) {
      return undefined;
    }
    const program = this.program();
    if (program === undefined) {
      this.notifier.show({
        severity: 'error',
        text: 'fracht was not found, so the tests cannot be built. Set fracht.path, or install fracht in PATH.',
        actions: ['open-setting', 'installation'],
      });
    }
    return program;
  }

  private async runTests(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    profile: 'run' | 'debug',
  ): Promise<TestRunRecord> {
    const recorder = new RunRecorder(this.controller.createTestRun(request), profile);
    this.records.push(recorder);
    this.records.splice(0, Math.max(0, this.records.length - KEPT_RECORDS));
    try {
      if (this.ready() !== undefined) {
        await this.runRequest(request, token, recorder, profile);
      }
    } catch (error) {
      this.log.error(`The test run failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    } finally {
      recorder.end();
    }
    return recorder.record;
  }

  private async runRequest(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    recorder: RunRecorder,
    profile: 'run' | 'debug',
  ): Promise<void> {
    const included = request.include ?? [...this.controller.items].map(([, item]) => item);
    const nodes = (items: readonly vscode.TestItem[]): TestNode[] =>
      items.map((item) => parseTestId(item.id)).filter((node): node is TestNode => node !== undefined);
    const include = nodes(included);
    const exclude = nodes(request.exclude ?? []);
    // One package after the other, as `fracht test` runs one test program after the other: the
    // tests of one package may share files, and a build would wait for the other's lock anyway.
    for (const directory of this.packages.packages) {
      const requested = included.filter((item) => parseTestId(item.id)?.directory === directory);
      if (requested.length === 0) {
        continue;
      }
      if (token.isCancellationRequested) {
        return;
      }
      await this.runPackage(directory, requested, include, exclude, recorder, token, profile);
    }
  }

  private enqueue(item: vscode.TestItem, recorder: RunRecorder): void {
    if (item.children.size === 0) {
      recorder.enqueued(item);
      return;
    }
    item.children.forEach((child) => {
      const node = parseTestId(child.id);
      if (node?.kind !== 'case' || !isDisabled(node)) {
        this.enqueue(child, recorder);
      }
    });
  }

  private async runPackage(
    directory: string,
    requested: readonly vscode.TestItem[],
    include: readonly TestNode[],
    exclude: readonly TestNode[],
    recorder: RunRecorder,
    token: vscode.CancellationToken,
    profile: 'run' | 'debug',
  ): Promise<void> {
    const selection = this.selections.get(directory);
    if (profile === 'debug' && selection.target !== undefined) {
      for (const item of requested) {
        recorder.errored(item, foreignTargetMessage(selection.target));
      }
      return;
    }
    for (const item of requested) {
      this.enqueue(item, recorder);
    }
    const built = await this.build(directory, token);
    if (built !== 'built') {
      const text = built === 'stopped' ? stoppedBuildMessage() : (this.buildErrors.get(directory) ?? '');
      if (built === 'failed') {
        requested.forEach((item) => {
          recorder.errored(item, text);
        });
      }
      this.sync();
      return;
    }
    await this.loadPackage(directory, false);
    this.sync();
    const state = this.states.get(directory);
    if (state?.metadata === undefined) {
      requested.forEach((item) => {
        recorder.errored(item, state?.error ?? '');
      });
      return;
    }
    for (const test of state.metadata.tests) {
      if (token.isCancellationRequested) {
        return;
      }
      const listing = test.googletest ? this.listings.get(test.path) : undefined;
      const choice = chooseCases(directory, test.name, listing?.list, include, exclude);
      const programItem = this.items.get(testId({ kind: 'program', directory, program: test.name }));
      if (choice === undefined || programItem === undefined) {
        continue;
      }
      if (listing?.error !== undefined) {
        recorder.errored(programItem, listing.error);
        continue;
      }
      const run = {
        directory,
        test,
        choice,
        list: listing?.list,
        programItem,
        target: selection.target,
        runEnvironment: state.metadata.runEnvironment,
      };
      if (profile === 'debug') {
        await this.debugProgram(run, recorder, token);
      } else {
        await this.runProgram(run, recorder, token);
      }
    }
  }

  private caseItemsOf(run: ProgramRun): Map<string, vscode.TestItem> {
    const found = new Map<string, vscode.TestItem>();
    for (const test of run.list === undefined ? [] : allCases(run.list)) {
      const item = this.items.get(
        testId({ kind: 'case', directory: run.directory, program: run.test.name, suite: test.suite, name: test.name }),
      );
      const chosen = run.choice.kind === 'all' ? !isDisabled(test) : run.choice.names.has(fullName(test));
      if (item !== undefined && chosen) {
        found.set(fullName(test), item);
      }
    }
    return found;
  }

  private report(item: vscode.TestItem, result: CaseResult, directory: string, recorder: RunRecorder): void {
    switch (result.outcome) {
      case 'passed':
        recorder.passed(item, result.durationMilliseconds);
        break;
      case 'skipped':
        recorder.skipped(item);
        break;
      case 'failed': {
        const messages = result.findings.map((finding) => testMessage(finding, directory));
        recorder.failed(
          item,
          messages.length === 0 ? [new vscode.TestMessage('The test failed.')] : messages,
          result.durationMilliseconds,
        );
        break;
      }
    }
  }

  private notStarted(run: ProgramRun, end: ProgramEnd): string | undefined {
    if (end.kind === 'spawn-failed') {
      const foreign = isForeignProgram(end.code, end.errno, existsSync(run.test.path));
      return cannotRunMessage(run.test.path, end.message, foreign ? run.target : undefined);
    }
    if (run.target !== undefined && ranThroughShell(end.exit.code, fileStart(run.test.path))) {
      return cannotRunMessage(run.test.path, describeExit(end.exit), run.target);
    }
    return undefined;
  }

  private async runProgram(run: ProgramRun, recorder: RunRecorder, token: vscode.CancellationToken): Promise<void> {
    if (!run.test.googletest) {
      await this.runPlainProgram(run, recorder, token);
      return;
    }
    const cases = this.caseItemsOf(run);
    const starts = run.choice.kind === 'all' ? [[]] : filterRuns(run.list ?? [], run.choice.names);
    const color = (process.env.NO_COLOR ?? '') === '';
    const reported = new Set<string>();
    for (const args of starts) {
      if (token.isCancellationRequested) {
        return;
      }
      const results = scratchFile(this.scratch, 'results');
      const command = {
        program: run.test.path,
        args: [...args, ...(color ? ['--gtest_color=yes'] : []), `--gtest_output=json:${results}`],
      };
      this.log.info(`Running ${describeCommand(command)} in ${run.directory}`);
      const stream = new GoogletestStream();
      let current: vscode.TestItem | undefined;
      let failures = 0;
      const program = startTestProgram(
        command.program,
        command.args,
        run.directory,
        run.runEnvironment ?? {},
        (line, from) => {
          recorder.print(line, current);
          const event = from === 'stdout' ? stream.line(line) : undefined;
          if (event?.kind === 'started') {
            current = cases.get(event.name);
            if (current !== undefined) {
              recorder.started(current);
            }
          } else if (event?.kind === 'finished') {
            const item = cases.get(event.name);
            current = undefined;
            reported.add(event.name);
            failures += event.outcome === 'failed' ? 1 : 0;
            if (item !== undefined) {
              this.report(item, event, run.directory, recorder);
            }
          }
        },
      );
      const stop = token.onCancellationRequested(() => {
        program.stop();
      });
      const end = await program.ended;
      stop.dispose();
      const written = readAndRemove(results);
      const problem = this.notStarted(run, end);
      if (problem !== undefined) {
        for (const [name, item] of cases) {
          if (!reported.has(name)) {
            recorder.errored(item, problem);
          }
        }
        return;
      }
      if (isCancelled(token) || end.kind !== 'exited') {
        return;
      }
      const interrupted = stream.interrupted();
      if (interrupted !== undefined) {
        const item = cases.get(interrupted.name);
        reported.add(interrupted.name);
        failures++;
        if (item !== undefined) {
          const messages = [
            ...interrupted.findings.map((finding) => testMessage(finding, run.directory)),
            new vscode.TestMessage([interruptedMessage(end.exit), ...interrupted.output].join('\n')),
          ];
          recorder.failed(item, messages);
        }
      }
      if (written !== undefined && exitedNormally(end.exit)) {
        const parsed = parseResultJson(written);
        if (!parsed.ok) {
          this.log.warn(parsed.problem);
        }
        for (const result of parsed.ok ? parsed.results : []) {
          const item = cases.get(result.name);
          if (item !== undefined && !reported.has(result.name)) {
            reported.add(result.name);
            failures += result.outcome === 'failed' ? 1 : 0;
            this.report(item, result, run.directory, recorder);
          }
        }
      }
      if (end.exit.code !== 0 && failures === 0) {
        recorder.failed(run.programItem, [new vscode.TestMessage(failedOutsideTestsMessage(end.exit))]);
      }
    }
  }

  private async runPlainProgram(run: ProgramRun, recorder: RunRecorder, token: vscode.CancellationToken) {
    const item = run.programItem;
    recorder.started(item);
    this.log.info(`Running ${run.test.path} in ${run.directory}`);
    const started = Date.now();
    const program = startTestProgram(run.test.path, [], run.directory, run.runEnvironment ?? {}, (line) => {
      recorder.print(line, item);
    });
    const stop = token.onCancellationRequested(() => {
      program.stop();
    });
    const end = await program.ended;
    stop.dispose();
    const problem = this.notStarted(run, end);
    if (problem !== undefined) {
      recorder.errored(item, problem);
    } else if (end.kind === 'exited' && !isCancelled(token)) {
      if (end.exit.code === 0) {
        recorder.passed(item, Date.now() - started);
      } else {
        recorder.failed(item, [new vscode.TestMessage(programFailedMessage(end.exit))], Date.now() - started);
      }
    }
  }

  // Under the debugger the output goes to the debugger's terminal; googletest's result file
  // gives the results once the session ends.
  private async debugProgram(run: ProgramRun, recorder: RunRecorder, token: vscode.CancellationToken) {
    const cases = this.caseItemsOf(run);
    const items = run.test.googletest && cases.size > 0 ? [...cases.values()] : [run.programItem];
    const chosen = chooseInstalledDebugger(this.notifier, this.platform);
    if (chosen === undefined) {
      items.forEach((item) => {
        recorder.errored(item, 'No debugger was started; see the message about the debugger.');
      });
      return;
    }
    const [filter = []] =
      run.choice.kind === 'all' || !run.test.googletest ? [[]] : filterRuns(run.list ?? [], run.choice.names);
    const results = run.test.googletest ? scratchFile(this.scratch, 'results') : undefined;
    const marker = randomUUID();
    const configuration = {
      ...debugConfiguration(
        {
          name: `Debug ${items.length === 1 ? (items[0]?.label ?? run.test.name) : run.test.name}`,
          program: run.test.path,
          args: [...filter, ...(results === undefined ? [] : [`--gtest_output=json:${results}`])],
          cwd: run.directory,
          env: {},
        },
        chosen,
        this.platform,
      ),
      [SESSION_MARKER]: marker,
      ...this.environments.reserve(run.runEnvironment),
    };
    this.log.info(`Debugging tests: ${JSON.stringify(configuration)}`);
    items.forEach((item) => {
      recorder.started(item);
    });
    const ours = (session: vscode.DebugSession): boolean => {
      const value: unknown = session.configuration[SESSION_MARKER];
      return value === marker;
    };
    let session: vscode.DebugSession | undefined;
    const listeners: vscode.Disposable[] = [];
    const ended = new Promise<void>((resolve) => {
      listeners.push(
        vscode.debug.onDidStartDebugSession((started) => {
          if (ours(started)) {
            session = started;
          }
        }),
        vscode.debug.onDidTerminateDebugSession((terminated) => {
          if (ours(terminated)) {
            resolve();
          }
        }),
        token.onCancellationRequested(() => {
          if (session !== undefined) {
            void vscode.debug.stopDebugging(session);
          } else {
            resolve();
          }
        }),
      );
    });
    try {
      const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(run.directory));
      const started = await vscode.debug.startDebugging(folder, configuration, { testRun: recorder.run });
      if (!started) {
        items.forEach((item) => {
          recorder.errored(
            item,
            'The debugger did not start; the Debug Console or the output of the debugger says why.',
          );
        });
        return;
      }
      await ended;
    } finally {
      listeners.forEach((listener) => {
        listener.dispose();
      });
    }
    const written = results === undefined ? undefined : readAndRemove(results);
    const parsed = written === undefined ? undefined : parseResultJson(written);
    for (const result of parsed?.ok === true ? parsed.results : []) {
      const item = cases.get(result.name);
      if (item !== undefined) {
        this.report(item, result, run.directory, recorder);
      }
    }
  }
}

interface ProgramRun {
  readonly directory: string;
  readonly test: TestProgram;
  readonly choice: ProgramChoice;
  readonly list: TestList | undefined;
  readonly programItem: vscode.TestItem;
  readonly target: string | undefined;
  readonly runEnvironment: Readonly<Record<string, string>> | undefined;
}

function snapshot(item: vscode.TestItem): TestItemSnapshot {
  const error = item.error;
  return {
    id: item.id,
    label: item.label,
    ...(item.description === undefined || item.description === '' ? {} : { description: item.description }),
    ...(item.uri === undefined ? {} : { file: item.uri.fsPath }),
    ...(item.range === undefined ? {} : { line: item.range.start.line }),
    ...(error === undefined ? {} : { error: typeof error === 'string' ? error : error.value }),
    canResolveChildren: item.canResolveChildren,
    children: [...item.children].map(([, child]) => snapshot(child)),
  };
}
