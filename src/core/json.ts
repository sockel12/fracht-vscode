import * as path from 'node:path';

export class JsonShapeError extends Error {
  constructor(
    readonly location: string,
    readonly problem: string,
  ) {
    super(location === '' ? problem : `\`${location}\` ${problem}`);
    this.name = 'JsonShapeError';
  }
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new JsonShapeError('', `is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export class JsonObject {
  private readonly fields: ReadonlyMap<string, unknown>;

  private constructor(
    readonly location: string,
    value: object,
  ) {
    this.fields = new Map<string, unknown>(Object.entries(value));
  }

  static from(value: unknown, location: string): JsonObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new JsonShapeError(location, `is ${describe(value)}, not an object`);
    }
    return new JsonObject(location, value);
  }

  private at(key: string): string {
    return this.location === '' ? key : `${this.location}.${key}`;
  }

  private required(key: string): unknown {
    const value = this.fields.get(key);
    if (value === undefined) {
      throw new JsonShapeError(this.at(key), 'is missing');
    }
    return value;
  }

  string(key: string): string {
    return asString(this.required(key), this.at(key));
  }

  optionalString(key: string): string | undefined {
    const value = this.fields.get(key);
    return value === undefined ? undefined : asString(value, this.at(key));
  }

  absolutePath(key: string): string {
    return asAbsolutePath(this.required(key), this.at(key));
  }

  integer(key: string): number {
    return asInteger(this.required(key), this.at(key));
  }

  optionalInteger(key: string): number | undefined {
    const value = this.fields.get(key);
    return value === undefined ? undefined : asInteger(value, this.at(key));
  }

  boolean(key: string): boolean {
    const value = this.required(key);
    if (typeof value !== 'boolean') {
      throw new JsonShapeError(this.at(key), `is ${describe(value)}, not true or false`);
    }
    return value;
  }

  optionalStringMap(key: string): Readonly<Record<string, string>> | undefined {
    const value = this.fields.get(key);
    if (value === undefined) {
      return undefined;
    }
    const object = JsonObject.from(value, this.at(key));
    return Object.fromEntries([...object.fields].map(([name, text]) => [name, asString(text, object.at(name))]));
  }

  object(key: string): JsonObject {
    return JsonObject.from(this.required(key), this.at(key));
  }

  optionalObject(key: string): JsonObject | undefined {
    const value = this.fields.get(key);
    return value === undefined ? undefined : JsonObject.from(value, this.at(key));
  }

  has(key: string): boolean {
    return this.fields.has(key);
  }

  array<T>(key: string, read: (item: unknown, location: string) => T): readonly T[] {
    return asArray(this.required(key), this.at(key), read);
  }

  optionalArray<T>(key: string, read: (item: unknown, location: string) => T): readonly T[] | undefined {
    const value = this.fields.get(key);
    return value === undefined ? undefined : asArray(value, this.at(key), read);
  }
}

function asArray<T>(value: unknown, location: string, read: (item: unknown, location: string) => T): readonly T[] {
  if (!Array.isArray(value)) {
    throw new JsonShapeError(location, `is ${describe(value)}, not a list`);
  }
  return value.map((item: unknown, index) => read(item, `${location}[${String(index)}]`));
}

function asInteger(value: unknown, location: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new JsonShapeError(location, `is ${describe(value)}, not an integer`);
  }
  return value;
}

export function asString(value: unknown, location: string): string {
  if (typeof value !== 'string') {
    throw new JsonShapeError(location, `is ${describe(value)}, not a string`);
  }
  return value;
}

function asAbsolutePath(value: unknown, location: string): string {
  const text = asString(value, location);
  if (!path.isAbsolute(text)) {
    throw new JsonShapeError(location, `is "${text}", not an absolute path`);
  }
  return text;
}

function describe(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'a list';
  }
  switch (typeof value) {
    case 'string':
      return 'a string';
    case 'number':
      return `the number ${String(value)}`;
    case 'boolean':
      return String(value);
    case 'object':
      return 'an object';
    default:
      return typeof value;
  }
}
