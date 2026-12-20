import * as vscode from 'vscode';
import { readTaskDefinition } from './core/frachtCommands';
import { ProblemSets, type Problem, type ProblemKind, type RunReport } from './core/problems';
import type { PackageIndex } from './packageIndex';

const SEVERITIES = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  information: vscode.DiagnosticSeverity.Information,
} as const;

function range(line: number, character: number | undefined): vscode.Range {
  // An empty range: the editor marks the word that starts there.
  return character === undefined
    ? new vscode.Range(line, 0, line, Number.MAX_SAFE_INTEGER)
    : new vscode.Range(line, character, line, character);
}

function toDiagnostic(problem: Problem): vscode.Diagnostic {
  const diagnostic = new vscode.Diagnostic(
    range(problem.location.line, problem.location.character),
    problem.message,
    SEVERITIES[problem.severity],
  );
  diagnostic.source = problem.source;
  if (problem.code !== undefined) {
    diagnostic.code = problem.code;
  }
  if (problem.related.length > 0) {
    diagnostic.relatedInformation = problem.related.map(
      (note) =>
        new vscode.DiagnosticRelatedInformation(
          new vscode.Location(vscode.Uri.file(note.location.file), range(note.location.line, note.location.character)),
          note.message,
        ),
    );
  }
  return diagnostic;
}

// The Problems view's share of fracht's JSON messages: one collection for builds, one for lints.
export class BuildProblems implements vscode.Disposable {
  private readonly sets = new ProblemSets();
  private readonly collections: Readonly<Record<ProblemKind, vscode.DiagnosticCollection>>;
  private readonly disposables: { dispose(): unknown }[] = [];
  private knownPackages: readonly string[];

  constructor(private readonly packages: PackageIndex) {
    this.collections = {
      build: vscode.languages.createDiagnosticCollection('fracht-build'),
      lint: vscode.languages.createDiagnosticCollection('fracht-lint'),
    };
    this.knownPackages = packages.packages;
    this.disposables.push(
      this.collections.build,
      this.collections.lint,
      packages.onDidChange(() => {
        this.packagesChanged();
      }),
      vscode.tasks.onDidEndTaskProcess((event) => {
        this.taskEnded(event);
      }),
    );
  }

  finish(packageDirectory: string, report: RunReport): void {
    this.sets.finish(packageDirectory, report);
    this.publish(report.options.kind);
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  // A package that is gone, or whose workspace folder was closed, leaves no problems behind.
  private packagesChanged(): void {
    const current = this.packages.packages;
    if (current === this.knownPackages) {
      return;
    }
    this.knownPackages = current;
    if (this.sets.keepOnly(current)) {
      this.publish('build');
      this.publish('lint');
    }
  }

  // `fracht clean` removes what the problems of the last build came from.
  private taskEnded(event: vscode.TaskProcessEndEvent): void {
    const task = event.execution.task;
    const execution = task.execution;
    if (
      event.exitCode === 0 &&
      readTaskDefinition(task.definition)?.command === 'clean' &&
      task.definition.type === 'fracht' &&
      execution instanceof vscode.ProcessExecution &&
      execution.options?.cwd !== undefined
    ) {
      this.sets.clear(execution.options.cwd, 'build');
      this.publish('build');
    }
  }

  private publish(kind: ProblemKind): void {
    const collection = this.collections[kind];
    collection.clear();
    for (const [file, problems] of this.sets.byFile(kind)) {
      collection.set(vscode.Uri.file(file), problems.map(toDiagnostic));
    }
  }
}
