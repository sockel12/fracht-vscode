export type Profile = 'dev' | 'release';

export interface Selection {
  readonly profile: Profile;
  readonly target?: string;
}

export const DEFAULT_SELECTION: Selection = { profile: 'dev' };

const TARGET = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// fracht's rule for a triple (docs/content/reference/compiler-and-standard.md, Cross compiling).
export function checkTarget(text: string): string | undefined {
  const target = text.trim();
  if (target === '') {
    return 'Type a target triple, such as aarch64-linux-gnu.';
  }
  if (!TARGET.test(target)) {
    return 'A target has letters, digits, "-", "_" and ".", and starts with a letter or digit.';
  }
  return undefined;
}

export function readSelection(value: unknown): Selection {
  if (typeof value !== 'object' || value === null) {
    return DEFAULT_SELECTION;
  }
  const fields = new Map<string, unknown>(Object.entries(value));
  const profile = fields.get('profile') === 'release' ? 'release' : 'dev';
  const target = fields.get('target');
  return typeof target === 'string' && checkTarget(target) === undefined ? { profile, target } : { profile };
}

export function readTargets(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && checkTarget(item) === undefined)
    : [];
}

export function rememberTarget(targets: readonly string[], target: string, limit = 8): string[] {
  return [target, ...targets.filter((known) => known !== target)].slice(0, limit);
}

export function describeSelection(selection: Selection): string {
  return selection.target === undefined ? selection.profile : `${selection.profile} · ${selection.target}`;
}
