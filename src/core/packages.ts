import * as path from 'node:path';

export const MANIFEST = 'Fracht.toml';

// Directories at the top of a package that hold copies of other packages or fracht's output.
const NOT_PACKAGE_CONTENT = new Set(['build', 'vendor', 'upstream']);

// fracht's own rule (crates/fracht-core/src/layout.rs): compared exactly, so `.C` is C++.
const SOURCE_EXTENSIONS = new Set(['c', 'cc', 'cpp', 'cxx', 'c++', 'C', 'CPP']);
const HEADER_EXTENSIONS = new Set(['h', 'hh', 'hpp', 'hxx', 'h++', 'inl', 'ipp', 'tpp']);

export const CODE_FILE_GLOB = `**/*.{${[...SOURCE_EXTENSIONS, ...HEADER_EXTENSIONS].join(',')}}`;

export function isCodeFile(file: string): boolean {
  const base = path.basename(file);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) {
    return false;
  }
  const extension = base.slice(dot + 1);
  return SOURCE_EXTENSIONS.has(extension) || HEADER_EXTENSIONS.has(extension);
}

export function isInside(directory: string, file: string): boolean {
  const relative = path.relative(directory, file);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function segments(from: string, to: string): string[] {
  return path.relative(from, to).split(path.sep);
}

// Packages are the directories of the manifests, except those inside a hidden directory below
// a workspace folder, and those that sit in build/, vendor/ or upstream/ of another package.
export function packageDirectories(manifests: readonly string[], roots: readonly string[]): string[] {
  const directories = [...new Set(manifests.map((manifest) => path.dirname(manifest)))].sort();
  const visible = directories.filter((directory) => {
    const root = roots.find((candidate) => candidate === directory || isInside(candidate, directory));
    return root === undefined || root === directory || !segments(root, directory).some((part) => part.startsWith('.'));
  });
  return visible.filter(
    (directory) =>
      !visible.some(
        (other) =>
          other !== directory &&
          isInside(other, directory) &&
          NOT_PACKAGE_CONTENT.has(segments(other, directory)[0] ?? ''),
      ),
  );
}

// A workspace folder is a fracht project if a package lies in it or one directory below it, the
// rule that rust-analyzer applies to Cargo.toml. Only then are its packages found, however deep
// they lie; in any other folder, manifests are test fixtures or templates and none counts.
export function workspacePackages(manifests: readonly string[], roots: readonly string[]): string[] {
  const found = new Set<string>();
  for (const root of roots) {
    const inside = manifests.filter((manifest) => {
      const directory = path.dirname(manifest);
      return directory === root || isInside(root, directory);
    });
    const directories = packageDirectories(inside, [root]);
    if (directories.some((directory) => directory === root || segments(root, directory).length === 1)) {
      directories.forEach((directory) => found.add(directory));
    }
  }
  return [...found].sort();
}

export function packageOf(file: string, packages: readonly string[]): string | undefined {
  return packages
    .filter((directory) => isInside(directory, file))
    .sort((a, b) => b.length - a.length)
    .at(0);
}

// Whether a change of this file can change what `fracht compdb` writes for its package.
export function affectsCompileCommands(file: string, packages: readonly string[]): string | undefined {
  const directory = packageOf(file, packages);
  if (directory === undefined) {
    return undefined;
  }
  const parts = segments(directory, file);
  if (parts.length === 1 && parts[0] === MANIFEST) {
    return directory;
  }
  if (!isCodeFile(file)) {
    return undefined;
  }
  if (NOT_PACKAGE_CONTENT.has(parts[0] ?? '') || parts.slice(0, -1).some((part) => part.startsWith('.'))) {
    return undefined;
  }
  return directory;
}
