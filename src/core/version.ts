export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly preRelease: readonly string[];
}

export const MINIMUM_VERSION: Version = { major: 0, minor: 4, patch: 0, preRelease: [] };

const VERSION_LINE =
  /^fracht (0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-.]+)?(?: \(.*\))?$/;

export function parseVersionOutput(output: string): Version | undefined {
  const firstLine = output.split(/\r?\n/, 1)[0]?.trim() ?? '';
  const match = VERSION_LINE.exec(firstLine);
  if (match === null) {
    return undefined;
  }
  const [, major, minor, patch, preRelease] = match;
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    preRelease: preRelease === undefined ? [] : preRelease.split('.'),
  };
}

export function formatVersion(version: Version): string {
  const core = `${String(version.major)}.${String(version.minor)}.${String(version.patch)}`;
  return version.preRelease.length === 0 ? core : `${core}-${version.preRelease.join('.')}`;
}

// The order of Semantic Versioning 2.0.0, section 11.
export function compareVersions(a: Version, b: Version): number {
  const core = a.major - b.major || a.minor - b.minor || a.patch - b.patch;
  if (core !== 0) {
    return Math.sign(core);
  }
  if (a.preRelease.length === 0 || b.preRelease.length === 0) {
    return Math.sign(b.preRelease.length - a.preRelease.length);
  }
  const length = Math.min(a.preRelease.length, b.preRelease.length);
  for (let i = 0; i < length; i++) {
    const order = comparePreReleaseIdentifiers(a.preRelease[i] ?? '', b.preRelease[i] ?? '');
    if (order !== 0) {
      return order;
    }
  }
  return Math.sign(a.preRelease.length - b.preRelease.length);
}

function comparePreReleaseIdentifiers(a: string, b: string): number {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) {
    return Math.sign(Number(a) - Number(b));
  }
  if (aNumeric !== bNumeric) {
    return aNumeric ? -1 : 1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
