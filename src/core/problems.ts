import * as path from 'node:path';
import type { BuildMessage, CompilerMessage, FrachtMessage, Place } from './buildMessages';

// Compiler messages of `fracht build` and `fracht test --no-run`, or clang-tidy's of `fracht tidy`.
// The two are kept apart, so that a build does not remove what a lint found and the other way round.
export type ProblemKind = 'build' | 'lint';

export type ProblemSeverity = 'error' | 'warning' | 'information';

// Counted from 0, as editors count. Without a character, the problem covers the whole line.
export interface Location {
  readonly file: string;
  readonly line: number;
  readonly character?: number;
}

export interface RelatedNote {
  readonly location: Location;
  readonly message: string;
}

export interface Problem {
  readonly location: Location;
  readonly severity: ProblemSeverity;
  readonly message: string;
  readonly code?: string;
  readonly source: string;
  readonly related: readonly RelatedNote[];
}

export const FRACHT_SOURCE = 'fracht';

function location(place: Place, directory: string): Location {
  return {
    file: path.resolve(directory, place.file),
    line: place.line - 1,
    ...(place.column === undefined ? {} : { character: place.column - 1 }),
  };
}

// A top-level note, such as GCC's `#pragma message`, is information: it belongs to nothing else.
function severityOf(severity: CompilerMessage['severity']): ProblemSeverity {
  return severity === 'note' ? 'information' : severity;
}

export function compilerProblem(message: CompilerMessage, source: string, directory: string): Problem {
  const placeless = message.notes.filter((note) => note.place === undefined).map((note) => note.message);
  return {
    location: location(message.place, directory),
    severity: severityOf(message.severity),
    message: [message.message, ...placeless].join('\n'),
    ...(message.option === undefined ? {} : { code: message.option }),
    source,
    related: message.notes.flatMap((note) =>
      note.place === undefined ? [] : [{ location: location(note.place, directory), message: note.message }],
    ),
  };
}

export function frachtProblem(message: FrachtMessage, directory: string): Problem | undefined {
  if (message.place === undefined) {
    return undefined;
  }
  return {
    location: location(message.place, directory),
    severity: severityOf(message.severity),
    message: message.message,
    source: FRACHT_SOURCE,
    related: [],
  };
}

export interface RunOptions {
  readonly kind: ProblemKind;
  readonly source: string;
  // Relative paths in messages count from here: the directory fracht ran in.
  readonly directory: string;
  // A file the language server checks live; fracht's own message about it would appear twice.
  readonly checkedLive: (file: string) => boolean;
}

// What one run of fracht with --message-format json reported.
export class RunReport {
  private readonly found: Problem[] = [];
  private outcome: boolean | undefined;

  constructor(readonly options: RunOptions) {}

  accept(message: BuildMessage): void {
    switch (message.reason) {
      case 'compiler-message':
        this.found.push(compilerProblem(message, this.options.source, this.options.directory));
        break;
      case 'fracht-message': {
        const problem = frachtProblem(message, this.options.directory);
        if (problem !== undefined && !this.options.checkedLive(problem.location.file)) {
          this.found.push(problem);
        }
        break;
      }
      case 'build-finished':
        this.outcome = message.success;
        break;
      default:
        break;
    }
  }

  get problems(): readonly Problem[] {
    return this.found;
  }

  // Only a run that got to its end reported the complete set.
  get complete(): boolean {
    return this.outcome !== undefined;
  }

  get success(): boolean | undefined {
    return this.outcome;
  }
}

function unique(problems: readonly Problem[]): Problem[] {
  const seen = new Set<string>();
  return problems.filter((problem) => {
    const identity = JSON.stringify(problem);
    if (seen.has(identity)) {
      return false;
    }
    seen.add(identity);
    return true;
  });
}

// The problems of each package and kind. A header's warning comes once for every source that
// includes it, so the same problem is kept once.
export class ProblemSets {
  private readonly sets = new Map<string, Map<ProblemKind, readonly Problem[]>>();

  // A complete run replaces the set. One that ended early (stopped, or fracht died) adds what it
  // reported and removes nothing: it may not have reached the steps whose problems are there.
  finish(packageDirectory: string, report: RunReport): void {
    const kind = report.options.kind;
    const earlier = report.complete ? [] : (this.sets.get(packageDirectory)?.get(kind) ?? []);
    this.set(packageDirectory, kind, unique([...earlier, ...report.problems]));
  }

  clear(packageDirectory: string, kind: ProblemKind): void {
    this.set(packageDirectory, kind, []);
  }

  // Forgets the packages that are gone; returns whether anything was forgotten.
  keepOnly(packageDirectories: readonly string[]): boolean {
    let changed = false;
    for (const directory of [...this.sets.keys()]) {
      if (!packageDirectories.includes(directory)) {
        this.sets.delete(directory);
        changed = true;
      }
    }
    return changed;
  }

  byFile(kind: ProblemKind): Map<string, Problem[]> {
    const files = new Map<string, Problem[]>();
    for (const problem of unique([...this.sets.values()].flatMap((kinds) => kinds.get(kind) ?? []))) {
      const list = files.get(problem.location.file) ?? [];
      list.push(problem);
      files.set(problem.location.file, list);
    }
    return files;
  }

  private set(packageDirectory: string, kind: ProblemKind, problems: readonly Problem[]): void {
    const kinds = this.sets.get(packageDirectory) ?? new Map<ProblemKind, readonly Problem[]>();
    kinds.set(kind, problems);
    this.sets.set(packageDirectory, kinds);
  }
}
