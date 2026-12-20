import { JsonObject, JsonShapeError } from './json';

export type MessageSeverity = 'error' | 'warning' | 'note';

export interface Place {
  readonly file: string;
  readonly line: number;
  readonly column?: number;
}

export interface Note {
  readonly message: string;
  readonly place?: Place;
}

export interface CompilerMessage {
  readonly reason: 'compiler-message';
  readonly package: string;
  readonly severity: MessageSeverity;
  readonly message: string;
  readonly option?: string;
  readonly place: Place;
  readonly notes: readonly Note[];
  readonly rendered: string;
}

export interface ToolOutput {
  readonly reason: 'tool-output';
  readonly package: string;
  readonly step: string;
  readonly text: string;
}

export interface FrachtMessage {
  readonly reason: 'fracht-message';
  readonly severity: MessageSeverity;
  readonly message: string;
  readonly place?: Place;
}

export interface BuildFinished {
  readonly reason: 'build-finished';
  readonly success: boolean;
}

// A line with a reason this extension does not know: newer fracht versions may add some.
export interface OtherReason {
  readonly reason: 'other';
  readonly name: string;
}

export interface NotUnderstood {
  readonly reason: 'not-understood';
  readonly line: string;
  readonly problem: string;
}

export type BuildMessage = CompilerMessage | ToolOutput | FrachtMessage | BuildFinished | OtherReason | NotUnderstood;

export function parseMessageLine(line: string): BuildMessage {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return { reason: 'not-understood', line, problem: 'it is not JSON' };
  }
  try {
    return readMessage(JsonObject.from(value, ''));
  } catch (error) {
    if (error instanceof JsonShapeError) {
      return { reason: 'not-understood', line, problem: error.message };
    }
    throw error;
  }
}

function readMessage(object: JsonObject): BuildMessage {
  const reason = object.string('reason');
  switch (reason) {
    case 'compiler-message': {
      const option = object.optionalString('option');
      return {
        reason,
        package: object.string('package'),
        severity: readSeverity(object),
        message: object.string('message'),
        ...(option === undefined ? {} : { option }),
        place: readPlace(object),
        notes: object.array('notes', readNote),
        rendered: object.string('rendered'),
      };
    }
    case 'tool-output':
      return { reason, package: object.string('package'), step: object.string('step'), text: object.string('text') };
    case 'fracht-message': {
      const place = object.optionalString('file') === undefined ? undefined : readPlace(object);
      return {
        reason,
        severity: readSeverity(object),
        message: object.string('message'),
        ...(place === undefined ? {} : { place }),
      };
    }
    case 'build-finished':
      return { reason, success: object.boolean('success') };
    default:
      return { reason: 'other', name: reason };
  }
}

function readSeverity(object: JsonObject): MessageSeverity {
  const severity = object.string('severity');
  if (severity !== 'error' && severity !== 'warning' && severity !== 'note') {
    throw new JsonShapeError('severity', `is "${severity}", not error, warning or note`);
  }
  return severity;
}

function readPlace(object: JsonObject): Place {
  const column = object.optionalInteger('column');
  return {
    file: object.string('file'),
    line: positive(object, 'line', object.integer('line')),
    ...(column === undefined ? {} : { column: positive(object, 'column', column) }),
  };
}

function positive(object: JsonObject, key: string, value: number): number {
  if (value < 1) {
    throw new JsonShapeError(object.location === '' ? key : `${object.location}.${key}`, 'counts from 1');
  }
  return value;
}

function readNote(value: unknown, location: string): Note {
  const object = JsonObject.from(value, location);
  const place = object.optionalString('file') === undefined ? undefined : readPlace(object);
  return { message: object.string('message'), ...(place === undefined ? {} : { place }) };
}

// What fracht prints for the message without --message-format json, in the order it arrives.
export function terminalText(message: BuildMessage): string | undefined {
  switch (message.reason) {
    case 'compiler-message':
      return message.rendered;
    case 'tool-output':
      return message.text;
    case 'fracht-message':
      return `${message.severity}: ${message.message}\n`;
    case 'not-understood':
      return `${message.line}\n`;
    default:
      return undefined;
  }
}
