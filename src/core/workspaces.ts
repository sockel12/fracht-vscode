import * as path from 'node:path';
import type { MetadataDocument, WorkspaceInfo } from './metadata';
import { isInside } from './packages';
import type { Version } from './version';

export interface Workspace extends WorkspaceInfo {
  // The top has no [package]: it is not a package, and has no programs or tests of its own.
  readonly virtual: boolean;
}

export function declaresWorkspace(manifestText: string): boolean {
  return /^[ \t]*\[workspace(\.[^\]\n]*)?\]/m.test(manifestText);
}

export const WORKSPACES_MINIMUM_VERSION: Version = { major: 0, minor: 6, patch: 0, preRelease: [] };

// A member that takes a value from the top, such as `version = { workspace = true }`.
export function usesWorkspaceValue(manifestText: string): boolean {
  return /^[^#\n]*\bworkspace[ \t]*=[ \t]*true\b/m.test(manifestText);
}

// For a manifest that `fracht metadata` failed on: whether the cause is that this fracht does not
// know workspaces. Only the numbers before any pre-release part count, so that 0.6.0-rc.1 does not
// bring the hint.
export function workspaceNeedsNewerFracht(version: Version | undefined, manifestText: string | undefined): boolean {
  if (version === undefined || manifestText === undefined) {
    return false;
  }
  const { major, minor, patch } = version;
  const needed = WORKSPACES_MINIMUM_VERSION;
  const older =
    major !== needed.major
      ? major < needed.major
      : minor !== needed.minor
        ? minor < needed.minor
        : patch < needed.patch;
  return older && (declaresWorkspace(manifestText) || usesWorkspaceValue(manifestText));
}

// Cargo's rule: the nearest Fracht.toml with [workspace] in the directories above.
export function topAbove(
  directory: string,
  readManifest: (directory: string) => string | undefined,
): string | undefined {
  let current = directory;
  for (;;) {
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
    const text = readManifest(current);
    if (text !== undefined && declaresWorkspace(text)) {
      return current;
    }
  }
}

export function workspaceOf(document: MetadataDocument): Workspace | undefined {
  if (document.kind === 'workspace') {
    return { ...document.workspace, virtual: true };
  }
  return document.metadata.workspace === undefined ? undefined : { ...document.metadata.workspace, virtual: false };
}

export interface PackageLists {
  // The directories with a package: standalone packages and members, the top of a workspace that is a package too.
  readonly packages: readonly string[];
  // What a command can act on: the packages, and the top of each workspace without a package.
  readonly targets: readonly string[];
}

function within(directory: string, roots: readonly string[]): boolean {
  return roots.some((root) => root === directory || isInside(root, directory));
}

// `candidates` are the directories of the manifests that the search found. A workspace adds its
// members, at any depth, as fracht knows them; one that lies above the folders adds only members
// inside them.
export function packageLists(
  candidates: readonly string[],
  workspaces: readonly Workspace[],
  roots: readonly string[],
): PackageLists {
  const virtualTops = new Set(
    workspaces.filter((workspace) => workspace.virtual).map((workspace) => workspace.directory),
  );
  const members = workspaces.flatMap((workspace) => workspace.members.map((member) => member.directory));
  const packages = [...new Set([...candidates, ...members.filter((member) => within(member, roots))])]
    .filter((directory) => !virtualTops.has(directory))
    .sort();
  const tops = [...virtualTops].filter((directory) => within(directory, roots));
  return { packages, targets: [...new Set([...packages, ...tops])].sort() };
}

export function workspaceFor(directory: string, workspaces: readonly Workspace[]): Workspace | undefined {
  return workspaces.find(
    (workspace) =>
      workspace.directory === directory || workspace.members.some((member) => member.directory === directory),
  );
}

// The one directory that holds the profile and target of a build: the top of the workspace.
export function selectionDirectory(directory: string, workspaces: readonly Workspace[]): string {
  return workspaceFor(directory, workspaces)?.directory ?? directory;
}

export function compileCommandsFile(directory: string, workspaces: readonly Workspace[]): string {
  return workspaceFor(directory, workspaces)?.compileCommands ?? path.join(directory, 'build', 'compile_commands.json');
}

export function describeWorkspaces(workspaces: readonly Workspace[]): string {
  return workspaces
    .map(
      (workspace) =>
        `${workspace.directory}${workspace.virtual ? ' (no package)' : ''}: ${workspace.members.map((member) => member.name).join(', ') || 'no members'}`,
    )
    .join('; ');
}
