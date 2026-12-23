// A stand-in for the fracht program in tests. Its behavior comes from the environment:
//   FAKE_FRACHT_VERSION  what `--version` reports (default 0.4.0)
//   FAKE_FRACHT_LSP      `serve` (default): a minimal language server; `crash`: a server that
//                        exits soon after it is initialized
//   FAKE_FRACHT_CALLS    a file that gets one JSON line { args, cwd } per command other than
//                        `--version` and `lsp`
// The language server reports every key in [package] that fracht does not know, and lists
// tables and keys as document symbols. `build`, `test --no-run` and `tidy` replay what a real
// fracht printed (samples/, written by scripts/message-samples.mjs), with the sample's package
// directory replaced by the current one; `fake-fracht.json` in that directory picks the samples
// per command, such as { "build": ["warning", "template-error"] }, and the sample `slow` starts a
// compiler stand-in, writes both process ids to build/fake-slow.json and waits to be stopped.
// `compdb` writes build/compile_commands.json, or fails while the manifest has the line
// `fail-compdb = true` or, with `--locked`, while Fracht.lock has a line `# stale`; `clean` forgets the earlier runs (and leaves build/ to the other tests); `new` creates a package directory.
// `metadata` describes src/main.cpp, src/bin/*.cpp and tests/ as fracht would, or fails while the
// manifest has the line `fail-metadata = true`, and adds the object `run-environment` of fake-fracht.json
// as the key of that name; with FAKE_FRACHT_VERSION 0.6.0 or newer, a Fracht.toml with [workspace] (`members`, `exclude`, one `*` as a whole name) is
// a workspace as in fracht 0.6.0; `run` prints what it would run. A `test --no-run`
// that succeeds writes the test programs that `metadata` names (see writeTestPrograms).
import { spawn } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import * as path from 'node:path';

const version = process.env.FAKE_FRACHT_VERSION ?? '0.4.0';
const lspMode = process.env.FAKE_FRACHT_LSP ?? 'serve';

const PACKAGE_KEYS = new Set(['name', 'version', 'cxx-std', 'c-std', 'description', 'license', 'authors']);

interface Diagnostic {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  severity: number;
  source: string;
  message: string;
}

export function diagnose(text: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  let table = '';
  text.split(/\r?\n/).forEach((line, index) => {
    const header = /^\s*\[([^\]]*)\]/.exec(line);
    if (header !== null) {
      table = (header[1] ?? '').trim();
      return;
    }
    const key = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line);
    const name = key?.[1];
    if (table === 'package' && name !== undefined && !PACKAGE_KEYS.has(name)) {
      const start = line.indexOf(name);
      diagnostics.push({
        range: { start: { line: index, character: start }, end: { line: index, character: start + name.length } },
        severity: 1,
        source: 'fracht',
        message: `unknown key \`${name}\` in [package]`,
      });
    }
  });
  return diagnostics;
}

function send(message: object): void {
  const body = JSON.stringify({ jsonrpc: '2.0', ...message });
  process.stdout.write(`Content-Length: ${String(Buffer.byteLength(body, 'utf8'))}\r\n\r\n${body}`);
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? new Map<string, unknown>(Object.entries(value)).get(key)
    : undefined;
}

const documents = new Map<string, string>();

interface DocumentSymbol {
  name: string;
  kind: number;
  range: Diagnostic['range'];
  selectionRange: Diagnostic['range'];
  children: DocumentSymbol[];
}

export function symbols(text: string): DocumentSymbol[] {
  const tables: DocumentSymbol[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const range = { start: { line: index, character: 0 }, end: { line: index, character: line.length } };
    const header = /^\s*\[([^\]]*)\]/.exec(line);
    if (header !== null) {
      tables.push({ name: (header[1] ?? '').trim(), kind: 19, range, selectionRange: range, children: [] });
      return;
    }
    const key = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line)?.[1];
    const table = tables.at(-1);
    if (key !== undefined && table !== undefined) {
      table.children.push({ name: key, kind: 7, range, selectionRange: range, children: [] });
    }
  });
  return tables;
}

function publish(document: unknown): void {
  const uri = field(document, 'uri');
  const text = field(document, 'text');
  if (typeof uri === 'string' && typeof text === 'string') {
    documents.set(uri, text);
    send({
      method: 'textDocument/publishDiagnostics',
      params: { uri, diagnostics: diagnose(text) },
    });
  }
}

function handle(message: unknown): void {
  const method = field(message, 'method');
  const id = field(message, 'id');
  const params = field(message, 'params');
  const requestId = typeof id === 'number' || typeof id === 'string' ? id : null;
  switch (method) {
    case 'initialize':
      send({
        id: requestId,
        result: {
          capabilities: { textDocumentSync: 1, documentSymbolProvider: true },
          serverInfo: { name: 'fake fracht', version },
        },
      });
      break;
    case 'initialized':
      process.stderr.write(`fake fracht ${version}: language server ${String(process.pid)} running\n`);
      if (lspMode === 'crash') {
        setTimeout(() => process.exit(3), 100);
      }
      break;
    case 'textDocument/didOpen': {
      const document = field(params, 'textDocument');
      process.stderr.write(`opened ${String(field(document, 'uri'))} as ${String(field(document, 'languageId'))}\n`);
      publish(document);
      break;
    }
    case 'textDocument/didChange': {
      const changes = field(params, 'contentChanges');
      const last: unknown = Array.isArray(changes) ? changes.at(-1) : undefined;
      const uri = field(field(params, 'textDocument'), 'uri');
      publish({ uri, text: field(last, 'text') });
      break;
    }
    case 'textDocument/documentSymbol': {
      const uri = field(field(params, 'textDocument'), 'uri');
      send({ id: requestId, result: symbols(typeof uri === 'string' ? (documents.get(uri) ?? '') : '') });
      break;
    }
    case 'shutdown':
      send({ id: requestId, result: null });
      break;
    case 'exit':
      process.exit(0);
      break;
    default:
      if (requestId !== null) {
        send({ id: requestId, error: { code: -32601, message: `${String(method)} is not supported` } });
      }
  }
}

function serve(): void {
  let buffer = Buffer.alloc(0);
  process.stdin.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) {
        return;
      }
      const length = /Content-Length: (\d+)/i.exec(buffer.subarray(0, headerEnd).toString('ascii'))?.[1];
      const bodyStart = headerEnd + 4;
      const bodyEnd = bodyStart + Number(length);
      if (length === undefined || buffer.length < bodyEnd) {
        return;
      }
      const body: unknown = JSON.parse(buffer.subarray(bodyStart, bodyEnd).toString('utf8'));
      buffer = buffer.subarray(bodyEnd);
      handle(body);
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

const SAMPLES = path.join(__dirname, '..', '..', '..', 'test', 'fake-fracht', 'samples');
// The package directory of a sample: the scratch directory of scripts/message-samples.mjs became /home/you.
const SAMPLE_DIRECTORY = /\/home\/you\/[^/\s:]+/g;

function relocate(value: unknown, directory: string): unknown {
  if (typeof value === 'string') {
    return value.replaceAll(SAMPLE_DIRECTORY, directory);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => relocate(item, directory));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, relocate(item, directory)]));
  }
  return value;
}

export function sampleLines(name: string, directory: string): string[] {
  return readFileSync(path.join(SAMPLES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.stringify(relocate(JSON.parse(line), directory)));
}

function sampleProgress(name: string, directory: string): string {
  const text = readFileSync(path.join(SAMPLES, `${name}.stderr`), 'utf8');
  return text.replaceAll(SAMPLE_DIRECTORY, directory);
}

function chosenOptions(cwd: string): unknown {
  const file = path.join(cwd, 'fake-fracht.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
}

function shellWord(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

function chosenSamples(cwd: string, command: string, fallback: readonly string[]): readonly string[] {
  const chosen = field(chosenOptions(cwd), command);
  return Array.isArray(chosen) && chosen.every((name) => typeof name === 'string') ? chosen : fallback;
}

function waitToBeStopped(cwd: string): void {
  // Stands in for a compiler that fracht started: the same process group, a process of its own.
  const compiler = spawn('/bin/sleep', ['300'], { stdio: 'ignore' });
  mkdirSync(path.join(cwd, 'build'), { recursive: true });
  writeFileSync(
    path.join(cwd, 'build', 'fake-slow.json'),
    JSON.stringify({ fracht: process.pid, compiler: compiler.pid }),
  );
  setInterval(() => undefined, 60_000);
}

// Replays the samples: their messages as one run, ending with the last sample's build-finished.
function replay(cwd: string, command: string, samples: readonly string[], json: boolean): number {
  let success = true;
  for (const name of samples) {
    if (name === 'slow') {
      waitToBeStopped(cwd);
      return -1;
    }
    process.stderr.write(sampleProgress(name, cwd));
    for (const line of sampleLines(name, cwd)) {
      const message: unknown = JSON.parse(line);
      if (field(message, 'reason') === 'build-finished') {
        success = success && field(message, 'success') === true;
        continue;
      }
      if (json) {
        process.stdout.write(`${line}\n`);
      } else {
        const text = field(message, 'rendered') ?? field(message, 'text');
        const fracht = field(message, 'message');
        process.stderr.write(
          typeof text === 'string' ? text : `${String(field(message, 'severity'))}: ${String(fracht)}\n`,
        );
      }
    }
  }
  if (json) {
    process.stdout.write(`${JSON.stringify({ reason: 'build-finished', success })}\n`);
  }
  mkdirSync(path.join(cwd, 'build'), { recursive: true });
  writeFileSync(path.join(cwd, 'build', `fake-${command}-runs`), '');
  return success ? 0 : 1;
}

function build(cwd: string, args: readonly string[]): number {
  const json = args.includes('--message-format');
  const [command = 'build'] = args;
  if (command === 'test' && !args.includes('--no-run')) {
    if (json) {
      process.stderr.write('error: the following required arguments were not provided:\n  --no-run\n');
      return 2;
    }
    process.stderr.write(`     Running build/dev/bin/${path.basename(cwd)}-tests\n`);
    process.stdout.write('all tests passed\n');
    return 0;
  }
  const wanted = command === 'test' ? optionValue(args, '--test') : undefined;
  if (wanted !== undefined && !describe(cwd, args).tests.some((test) => test.name === wanted)) {
    process.stderr.write(`error: no test program named \`${wanted}\` in this package\n`);
    return 1;
  }
  const again = existsSync(path.join(cwd, 'build', `fake-${command}-runs`));
  const fallback = { build: [again ? 'warning-again' : 'warning'], test: ['test-no-run'], tidy: ['tidy'] };
  const samples = chosenSamples(
    cwd,
    command,
    command === 'test' ? fallback.test : command === 'tidy' ? fallback.tidy : fallback.build,
  );
  const exitCode = replay(cwd, command, samples, json);
  if (command === 'test' && exitCode === 0) {
    const top = workspaceTop(cwd);
    const directories = top === cwd ? members(top).map((member) => member.directory) : [cwd];
    for (const directory of directories) {
      writeTestPrograms(directory, args);
    }
  }
  return exitCode;
}

function compdb(cwd: string, args: readonly string[]): number {
  const manifest = path.join(cwd, 'Fracht.toml');
  if (readFileSync(manifest, 'utf8').includes('fail-compdb = true')) {
    process.stderr.write(`error: ${manifest}: TOML parse error at line 1, column 1\n`);
    return 1;
  }
  const lock = path.join(cwd, 'Fracht.lock');
  if (args.includes('--locked') && existsSync(lock) && readFileSync(lock, 'utf8').includes('# stale')) {
    process.stderr.write(
      'error: Fracht.lock is out of date and `--locked` forbids changing it\n  run without `--locked` to update it\n',
    );
    return 1;
  }
  const file = path.join(workspaceTop(cwd) ?? cwd, 'build', 'compile_commands.json');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '[]\n');
  process.stdout.write('Wrote build/compile_commands.json\n');
  return 0;
}

function optionValue(args: readonly string[], option: string): string | undefined {
  const index = args.indexOf(option);
  return index < 0 ? undefined : args[index + 1];
}

function sourcesIn(directory: string): string[] {
  return existsSync(directory)
    ? readdirSync(directory)
        .filter((file) => file.endsWith('.cpp'))
        .sort()
    : [];
}

interface TestProgram {
  readonly name: string;
  readonly path: string;
  readonly sources: readonly string[];
  readonly googletest: boolean;
}

// From 0.6.0 on, a Fracht.toml with [workspace] makes the packages below it members that share
// one build/ and one compile_commands.json at the top; a top without [package] is no package.
function supportsWorkspaces(): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return major > 0 || minor >= 6;
}

function declaresWorkspace(manifest: string): boolean {
  return /^\s*\[workspace\]/m.test(manifest);
}

function workspaceTop(cwd: string): string | undefined {
  if (!supportsWorkspaces()) {
    return undefined;
  }
  for (let directory = cwd; ; directory = path.dirname(directory)) {
    const file = path.join(directory, 'Fracht.toml');
    if (existsSync(file) && declaresWorkspace(readFileSync(file, 'utf8'))) {
      const excluded = stringList(readFileSync(file, 'utf8'), 'exclude').map((entry) => path.join(directory, entry));
      return excluded.some((entry) => cwd === entry || cwd.startsWith(`${entry}${path.sep}`)) ? undefined : directory;
    }
    if (path.dirname(directory) === directory) {
      return undefined;
    }
  }
}

function stringList(manifest: string, key: string): string[] {
  const list = new RegExp(`^${key}\\s*=\\s*\\[([^\\]]*)\\]`, 'm').exec(manifest)?.[1] ?? '';
  return [...list.matchAll(/"([^"]*)"/g)].map((match) => match[1] ?? '');
}

function expand(top: string, pattern: string): string[] {
  const [first = '', ...rest] = pattern.split('/');
  const names = first === '*' ? (existsSync(top) ? readdirSync(top).sort() : []) : [first];
  return names.flatMap((name) => {
    const directory = path.join(top, name);
    return rest.length === 0 ? [directory] : expand(directory, rest.join('/'));
  });
}

interface Member {
  readonly name: string;
  readonly directory: string;
}

function members(top: string): Member[] {
  const text = readFileSync(path.join(top, 'Fracht.toml'), 'utf8');
  const excluded = stringList(text, 'exclude').map((entry) => path.join(top, entry));
  const directories = [
    ...(/^\[package\]/m.test(text) ? [top] : []),
    ...stringList(text, 'members')
      .flatMap((pattern) => expand(top, pattern))
      .filter((directory) => existsSync(path.join(directory, 'Fracht.toml')) && !excluded.includes(directory)),
  ];
  return directories.sort().map((directory) => ({ name: packageName(directory), directory }));
}

function packageName(directory: string): string {
  const text = readFileSync(path.join(directory, 'Fracht.toml'), 'utf8');
  return /^name = "([^"]+)"/m.exec(text)?.[1] ?? path.basename(directory);
}

function workspaceObject(top: string): object {
  return {
    directory: top,
    manifest: path.join(top, 'Fracht.toml'),
    'build-directory': path.join(top, 'build'),
    'compile-commands': path.join(top, 'build', 'compile_commands.json'),
    members: members(top),
  };
}

function describe(cwd: string, args: readonly string[]): { metadata: object; tests: TestProgram[] } {
  const manifest = readFileSync(path.join(cwd, 'Fracht.toml'), 'utf8');
  const name = /^name = "([^"]+)"/m.exec(manifest)?.[1] ?? path.basename(cwd);
  const profile = args.includes('--release') ? 'release' : 'dev';
  const target = optionValue(args, '--target');
  const top = workspaceTop(cwd);
  const output = path.join(
    top ?? cwd,
    'build',
    ...(target === undefined ? [] : ['target', target]),
    profile,
    ...(top === undefined ? [] : [name]),
  );
  const bin = (file: string): string => path.join(output, 'bin', file);
  const programs = [
    ...(existsSync(path.join(cwd, 'src', 'main.cpp')) ? [{ name, path: bin(name), sources: ['src/main.cpp'] }] : []),
    ...sourcesIn(path.join(cwd, 'src', 'bin')).map((file) => {
      const program = file.slice(0, -'.cpp'.length);
      return { name: program, path: bin(program), sources: [`src/bin/${file}`] };
    }),
  ];
  const testSources = sourcesIn(path.join(cwd, 'tests'));
  const tests =
    testSources.length === 0
      ? []
      : [
          {
            name,
            path: bin(`${name}-tests`),
            sources: testSources.map((file) => `tests/${file}`),
            googletest: manifest.includes('googletest'),
          },
        ];
  const runEnvironment = field(chosenOptions(cwd), 'run-environment');
  return {
    metadata: {
      format: 1,
      fracht: version,
      package: { name, version: '0.1.0', directory: cwd, manifest: path.join(cwd, 'Fracht.toml') },
      build: {
        profile,
        ...(target === undefined ? {} : { target }),
        directory: output,
        'compile-commands': path.join(top ?? cwd, 'build', 'compile_commands.json'),
      },
      programs,
      tests,
      ...(runEnvironment === undefined ? {} : { 'run-environment': runEnvironment }),
      ...(top === undefined ? {} : { workspace: workspaceObject(top) }),
    },
    tests,
  };
}

function metadata(cwd: string, args: readonly string[]): number {
  const manifest = readFileSync(path.join(cwd, 'Fracht.toml'), 'utf8');
  if (manifest.includes('fail-metadata = true')) {
    process.stderr.write(`error: ${path.join(cwd, 'Fracht.toml')}: TOML parse error at line 1, column 1\n`);
    return 1;
  }
  const top = workspaceTop(cwd);
  if (top !== undefined && !/^\[package\]/m.test(manifest) && declaresWorkspace(manifest)) {
    process.stdout.write(
      `${JSON.stringify({ format: 1, fracht: version, workspace: workspaceObject(top) }, null, 2)}\n`,
    );
    return 0;
  }
  if (!/^\[package\]/m.test(manifest)) {
    process.stderr.write(`error: ${path.join(cwd, 'Fracht.toml')}: missing field \`package\`\n`);
    return 1;
  }
  process.stdout.write(`${JSON.stringify(describe(cwd, args).metadata, null, 2)}\n`);
  return 0;
}

// A program for another machine: an ELF header that no system executes.
const FOREIGN_PROGRAM = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]), Buffer.alloc(57)]);

// What `test --no-run` builds: a googletest program is the fake of googletest.ts; another one
// prints a line and exits with `plain-exit-code` of fake-fracht.json (default 0). With
// `--target`, each is a program this machine cannot execute.
function writeTestPrograms(cwd: string, args: readonly string[]): void {
  const exitCode = field(chosenOptions(cwd), 'plain-exit-code');
  for (const test of describe(cwd, args).tests) {
    mkdirSync(path.dirname(test.path), { recursive: true });
    if (args.includes('--target')) {
      writeFileSync(test.path, FOREIGN_PROGRAM);
      chmodSync(test.path, 0o755);
      continue;
    }
    const body = test.googletest
      ? `ELECTRON_RUN_AS_NODE=1 exec ${shellWord(process.execPath)} ${shellWord(path.join(__dirname, 'googletest.js'))} "$0" "$@"`
      : `echo "fake test program ${test.name}: checked, OUR_MODULE_PATH=\${OUR_MODULE_PATH-}"\nexit ${typeof exitCode === 'number' ? String(exitCode) : '0'}`;
    writeFileSync(test.path, `#!/bin/sh\n${body}\n`);
    chmodSync(test.path, 0o755);
  }
}

function run(args: readonly string[]): number {
  const cwd = process.cwd();
  const calls = process.env.FAKE_FRACHT_CALLS;
  if (calls !== undefined && calls !== '') {
    appendFileSync(calls, `${JSON.stringify({ args, cwd })}\n`);
  }
  switch (args[0]) {
    case 'build':
    case 'test':
    case 'tidy':
      return build(cwd, args);
    case 'clean':
      for (const marker of ['build', 'test', 'tidy']) {
        rmSync(path.join(cwd, 'build', `fake-${marker}-runs`), { force: true });
      }
      process.stderr.write(`     Removed ${path.join(cwd, 'build')}\n`);
      return 0;
    case 'compdb':
      return compdb(cwd, args);
    case 'metadata':
      return metadata(cwd, args);
    case 'run': {
      const separator = args.indexOf('--');
      const programArgs = separator < 0 ? [] : args.slice(separator + 1);
      process.stdout.write(`fake run of ${optionValue(args, '--bin') ?? '?'} with ${JSON.stringify(programArgs)}\n`);
      return 0;
    }
    case 'new': {
      const directory = path.join(cwd, args[1] ?? 'package');
      if (existsSync(directory)) {
        process.stderr.write(`error: ${directory} exists\n`);
        return 1;
      }
      mkdirSync(path.join(directory, 'src'), { recursive: true });
      writeFileSync(path.join(directory, 'Fracht.toml'), `[package]\nname = "${path.basename(directory)}"\n`);
      return 0;
    }
    default:
      process.stdout.write(`fake fracht ${args.join(' ')}: done\n`);
      return 0;
  }
}

function main(args: readonly string[]): void {
  const [command] = args;
  if (command === '--version' || command === '-V') {
    process.stdout.write(`fracht ${version} (fake 2026-12-20)\n`);
  } else if (command === 'lsp') {
    if (args.length > 1) {
      process.stderr.write(`error: unexpected argument '${args[1] ?? ''}' found\n`);
      process.exitCode = 2;
      return;
    }
    serve();
  } else {
    const exitCode = run(args);
    if (exitCode >= 0) {
      process.exitCode = exitCode;
    }
  }
}

if (require.main === module) {
  main(process.argv.slice(2));
}
