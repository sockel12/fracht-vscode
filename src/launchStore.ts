import type * as vscode from 'vscode';
import { executableKey, type Executable } from './core/programs';
import { readArguments } from './core/programArguments';

// What the user chose to run or debug last in a package, and the arguments of each program.
export class LaunchStore {
  constructor(private readonly state: vscode.Memento) {}

  last(packageDirectory: string): string | undefined {
    const value = this.state.get<unknown>(`fracht.lastExecutable:${packageDirectory}`);
    return typeof value === 'string' ? value : undefined;
  }

  setLast(packageDirectory: string, executable: Executable): Thenable<void> {
    return this.state.update(`fracht.lastExecutable:${packageDirectory}`, executableKey(executable));
  }

  args(packageDirectory: string, executable: Executable): string[] {
    return readArguments(this.state.get<unknown>(this.argsKey(packageDirectory, executable)));
  }

  setArgs(packageDirectory: string, executable: Executable, args: readonly string[]): Thenable<void> {
    return this.state.update(this.argsKey(packageDirectory, executable), [...args]);
  }

  private argsKey(packageDirectory: string, executable: Executable): string {
    return `fracht.arguments:${packageDirectory}:${executableKey(executable)}`;
  }
}
