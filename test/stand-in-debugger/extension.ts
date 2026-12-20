// A stand-in for a debugger extension in the integration tests: it contributes one debug type, as
// CodeLLDB, C/C++ or lldb-dap would, records each configuration it is started with in the file
// FRACHT_TEST_DEBUG_SESSIONS, and ends the session at once. write.ts makes one per extension id.
import { appendFileSync } from 'node:fs';
import * as vscode from 'vscode';

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? new Map<string, unknown>(Object.entries(value)).get(key)
    : undefined;
}

class RecordingAdapter extends vscode.Disposable implements vscode.DebugAdapter {
  private readonly sent: vscode.EventEmitter<vscode.DebugProtocolMessage>;
  private sequence = 1;
  readonly onDidSendMessage: vscode.Event<vscode.DebugProtocolMessage>;

  constructor(private readonly session: vscode.DebugSession) {
    const sent = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
    super(() => {
      sent.dispose();
    });
    this.sent = sent;
    this.onDidSendMessage = sent.event;
  }

  handleMessage(message: vscode.DebugProtocolMessage): void {
    const command = field(message, 'command');
    this.send({
      type: 'response',
      request_seq: field(message, 'seq'),
      success: true,
      command,
      body: command === 'initialize' ? { supportsConfigurationDoneRequest: true } : {},
    });
    if (command === 'initialize') {
      this.send({ type: 'event', event: 'initialized' });
    } else if (command === 'launch') {
      const record = process.env.FRACHT_TEST_DEBUG_SESSIONS ?? '';
      if (record !== '') {
        appendFileSync(record, `${JSON.stringify(this.session.configuration)}\n`);
      }
      this.send({ type: 'event', event: 'terminated' });
    }
  }

  private send(message: object): void {
    this.sent.fire({ seq: this.sequence++, ...message });
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const debuggers = field(field(context.extension.packageJSON, 'contributes'), 'debuggers');
  const type = field(Array.isArray(debuggers) ? debuggers[0] : undefined, 'type');
  if (typeof type !== 'string') {
    throw new Error('the stand-in debugger contributes no debug type');
  }
  context.subscriptions.push(
    vscode.debug.registerDebugAdapterDescriptorFactory(type, {
      createDebugAdapterDescriptor: (session) =>
        new vscode.DebugAdapterInlineImplementation(new RecordingAdapter(session)),
    }),
  );
}
