// A stand-in for the fracht program in tests. Its behavior comes from the environment:
//   FAKE_FRACHT_VERSION  what `--version` reports (default 0.4.0)
//   FAKE_FRACHT_LSP      `serve` (default): a minimal language server; `crash`: a server that
//                        exits soon after it is initialized
// The language server reports every key in [package] that fracht does not know.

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

function publish(document: unknown): void {
  const uri = field(document, 'uri');
  const text = field(document, 'text');
  if (typeof uri === 'string' && typeof text === 'string') {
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
        result: { capabilities: { textDocumentSync: 1 }, serverInfo: { name: 'fake fracht', version } },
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

function main(args: readonly string[]): void {
  const [command] = args;
  if (command === '--version' || command === '-V') {
    process.stdout.write(`fracht ${version} (fake 2026-12-20)\n`);
  } else if (command === 'lsp') {
    serve();
  } else {
    process.stderr.write(`error: the fake fracht does not know \`${args.join(' ')}\`\n`);
    process.exitCode = 2;
  }
}

if (require.main === module) {
  main(process.argv.slice(2));
}
