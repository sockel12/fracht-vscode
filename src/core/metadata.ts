import { asString, JsonObject, JsonShapeError, parseJson } from './json';

export const METADATA_FORMAT = 1;

export interface Metadata {
  readonly format: number;
  readonly frachtVersion: string;
  readonly package: PackageInfo;
  readonly build: BuildInfo;
  readonly programs: readonly Program[];
  readonly tests: readonly TestProgram[];
  readonly dependencies?: readonly Dependency[];
  readonly runEnvironment?: Readonly<Record<string, string>>;
}

export interface PackageInfo {
  readonly name: string;
  readonly version: string;
  readonly directory: string;
  readonly manifest: string;
  readonly cxxStd?: string;
  readonly cStd?: string;
}

export interface BuildInfo {
  readonly profile: string;
  readonly target?: string;
  readonly directory: string;
  readonly compileCommands: string;
}

export interface Program {
  readonly name: string;
  readonly path: string;
  readonly sources: readonly string[];
}

export interface TestProgram extends Program {
  readonly googletest: boolean;
}

export interface Dependency {
  readonly name: string;
  readonly version: string;
  readonly source?: string;
}

export interface MetadataError {
  readonly kind: 'metadata-invalid';
  readonly location: string;
  readonly problem: string;
  readonly message: string;
}

export type MetadataResult =
  { readonly ok: true; readonly metadata: Metadata } | { readonly ok: false; readonly error: MetadataError };

export function parseMetadata(text: string): MetadataResult {
  try {
    return { ok: true, metadata: readMetadata(parseJson(text)) };
  } catch (error) {
    if (error instanceof JsonShapeError) {
      return {
        ok: false,
        error: {
          kind: 'metadata-invalid',
          location: error.location,
          problem: error.problem,
          message: `the output of \`fracht metadata\` cannot be read: ${error.message}`,
        },
      };
    }
    throw error;
  }
}

function readMetadata(value: unknown): Metadata {
  const root = JsonObject.from(value, '');
  const format = root.integer('format');
  if (format !== METADATA_FORMAT) {
    throw new JsonShapeError(
      'format',
      `is ${String(format)}, but this extension reads format ${String(METADATA_FORMAT)}; install the version of the extension that matches your fracht`,
    );
  }
  // Absent when Fracht.lock is missing, unreadable or stale; then nothing is known about them.
  const dependencies = root.optionalArray('dependencies', readDependency);
  // Absent before fracht 0.6.0, and when there are no variables.
  const runEnvironment = root.optionalStringMap('run-environment');
  return {
    format,
    frachtVersion: root.string('fracht'),
    package: readPackage(root.object('package')),
    build: readBuild(root.object('build')),
    programs: root.array('programs', readProgram),
    tests: root.array('tests', readTestProgram),
    ...(dependencies === undefined ? {} : { dependencies }),
    ...(runEnvironment === undefined ? {} : { runEnvironment }),
  };
}

function readPackage(object: JsonObject): PackageInfo {
  const cxxStd = object.optionalString('cxx-std');
  const cStd = object.optionalString('c-std');
  return {
    name: object.string('name'),
    version: object.string('version'),
    directory: object.absolutePath('directory'),
    manifest: object.absolutePath('manifest'),
    ...(cxxStd === undefined ? {} : { cxxStd }),
    ...(cStd === undefined ? {} : { cStd }),
  };
}

function readBuild(object: JsonObject): BuildInfo {
  const target = object.optionalString('target');
  return {
    profile: object.string('profile'),
    directory: object.absolutePath('directory'),
    compileCommands: object.absolutePath('compile-commands'),
    ...(target === undefined ? {} : { target }),
  };
}

function readProgram(value: unknown, location: string): Program {
  const object = JsonObject.from(value, location);
  return {
    name: object.string('name'),
    path: object.absolutePath('path'),
    sources: object.array('sources', asString),
  };
}

function readTestProgram(value: unknown, location: string): TestProgram {
  const object = JsonObject.from(value, location);
  return { ...readProgram(value, location), googletest: object.boolean('googletest') };
}

function readDependency(value: unknown, location: string): Dependency {
  const object = JsonObject.from(value, location);
  const source = object.optionalString('source');
  return {
    name: object.string('name'),
    version: object.string('version'),
    ...(source === undefined ? {} : { source }),
  };
}
