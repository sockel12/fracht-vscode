// A stand-in for the fracht program in tests. Its behavior comes from the environment:
//   FAKE_FRACHT_VERSION  what `--version` reports (default 0.4.0)
//   FAKE_FRACHT_LSP      `serve` (default): a minimal language server; `crash`: a server that
//                        exits soon after it is initialized
//   FAKE_FRACHT_CALLS    a file that gets one JSON line { args, cwd } per command other than
//                        `--version` and `lsp`
// The language server reports every key in [package] that fracht does not know, and lists
// tables and keys as document symbols. `build` and `test` print compiler messages about
// src/main.cpp and fail; `compdb` writes build/compile_commands.json, or fails while the
// manifest has the line `fail-compdb = true`; `new` creates a package directory.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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

// Absolute paths, as fracht gives the compiler absolute paths of the package's sources.
function compilerMessages(cwd: string): string {
  const source = readdirSync(path.join(cwd, 'src')).sort()[0] ?? 'main.cpp';
  const main = path.join(cwd, 'src', source);
  return [
    `${main}:3:10: error: use of undeclared identifier 'y'`,
    '    3 |   return y;',
    '      |          ^',
    `${main}:1:11: warning: unused parameter 'x' [-Wunused-parameter]`,
    `${main}:5:6: note: candidate function`,
    '',
  ].join('\n');
}

function compdb(cwd: string): number {
  const manifest = path.join(cwd, 'Fracht.toml');
  if (readFileSync(manifest, 'utf8').includes('fail-compdb = true')) {
    process.stderr.write(`error: ${manifest}: TOML parse error at line 1, column 1\n`);
    return 1;
  }
  mkdirSync(path.join(cwd, 'build'), { recursive: true });
  writeFileSync(path.join(cwd, 'build', 'compile_commands.json'), '[]\n');
  process.stdout.write('Wrote build/compile_commands.json\n');
  return 0;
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
      process.stdout.write(`   Compiling ${path.basename(cwd)}\n`);
      process.stderr.write(compilerMessages(cwd));
      process.stderr.write('error: 1 step failed\n');
      return 1;
    case 'compdb':
      return compdb(cwd);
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
    process.exitCode = run(args);
  }
}

if (require.main === module) {
  main(process.argv.slice(2));
}
