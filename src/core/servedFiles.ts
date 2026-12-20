import * as path from 'node:path';

export interface FilePattern {
  readonly base?: string;
  readonly pattern: string;
}

// fracht's own rule: FRACHT_HOME, else $HOME/.fracht; a relative FRACHT_HOME counts from the
// directory fracht starts in, which for the language server is `workingDirectory`.
export function frachtHome(
  environment: Readonly<Record<string, string | undefined>>,
  workingDirectory: string,
): string | undefined {
  const explicit = environment.FRACHT_HOME;
  if (explicit !== undefined && explicit !== '') {
    return path.resolve(workingDirectory, explicit);
  }
  const home = environment.HOME;
  if (home !== undefined && home !== '') {
    return path.join(home, '.fracht');
  }
  return undefined;
}

export function servedFilePatterns(home: string | undefined): readonly FilePattern[] {
  const anywhere: FilePattern[] = [{ pattern: '**/Fracht.toml' }, { pattern: '**/.fracht/config.toml' }];
  if (home === undefined) {
    return anywhere;
  }
  return [...anywhere, { base: home, pattern: 'config.toml' }, { base: home, pattern: 'credentials.toml' }];
}

// Whether a file is one of servedFilePatterns.
export function isServedFile(file: string, home: string | undefined): boolean {
  const name = path.basename(file);
  const directory = path.dirname(file);
  return (
    name === 'Fracht.toml' ||
    (name === 'config.toml' && path.basename(directory) === '.fracht') ||
    ((name === 'config.toml' || name === 'credentials.toml') && home !== undefined && directory === home)
  );
}
