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
  readonly workspace?: WorkspaceInfo;
}

// Present from fracht 0.6.0, in a workspace. At the top of one that is no package, it is all there is.
export interface WorkspaceInfo {
  readonly directory: string;
  readonly manifest: string;
  readonly buildDirectory: string;
  readonly compileCommands: string;
  readonly members: readonly WorkspaceMember[];
}

export interface WorkspaceMember {
  readonly name: string;
  readonly directory: string;
}

export type MetadataDocument =
  | { readonly kind: 'package'; readonly metadata: Metadata }
  | { readonly kind: 'workspace'; readonly frachtVersion: string; readonly workspace: WorkspaceInfo };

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

export type MetadataDocumentResult =
  { readonly ok: true; readonly document: MetadataDocument } | { readonly ok: false; readonly error: MetadataError };

// The output of a package; the top of a workspace without a package is not one.
export function parseMetadata(text: string): MetadataResult {
  const parsed = parseMetadataDocument(text);
  if (!parsed.ok) {
    return parsed;
  }
  if (parsed.document.kind === 'workspace') {
    return {
      ok: false,
      error: {
        kind: 'metadata-invalid',
        location: 'package',
        problem: 'is missing',
        message:
          'the output of `fracht metadata` cannot be read: package is missing, as the directory is the top of a workspace that is no package',
      },
    };
  }
  return { ok: true, metadata: parsed.document.metadata };
}

export function parseMetadataDocument(text: string): MetadataDocumentResult {
  try {
    return { ok: true, document: readDocument(parseJson(text)) };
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

function readDocument(value: unknown): MetadataDocument {
  const root = JsonObject.from(value, '');
  const format = root.integer('format');
  if (format !== METADATA_FORMAT) {
    throw new JsonShapeError(
      'format',
      `is ${String(format)}, but this extension reads format ${String(METADATA_FORMAT)}; install the version of the extension that matches your fracht`,
    );
  }
  const workspace = root.optionalObject('workspace');
  if (workspace !== undefined && !root.has('package')) {
    return { kind: 'workspace', frachtVersion: root.string('fracht'), workspace: readWorkspace(workspace) };
  }
  return { kind: 'package', metadata: readMetadata(root, format, workspace) };
}

function readWorkspace(object: JsonObject): WorkspaceInfo {
  return {
    directory: object.absolutePath('directory'),
    manifest: object.absolutePath('manifest'),
    buildDirectory: object.absolutePath('build-directory'),
    compileCommands: object.absolutePath('compile-commands'),
    members: object.array('members', readMember),
  };
}

function readMember(value: unknown, location: string): WorkspaceMember {
  const object = JsonObject.from(value, location);
  return { name: object.string('name'), directory: object.absolutePath('directory') };
}

function readMetadata(root: JsonObject, format: number, workspaceObject: JsonObject | undefined): Metadata {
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
    ...(workspaceObject === undefined ? {} : { workspace: readWorkspace(workspaceObject) }),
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
