import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  messageSteps,
  type RunStep,
  readTaskDefinition,
  TASK_COMMANDS,
  taskArgs,
  taskCommandInfo,
  type FrachtCommand,
} from './core/frachtCommands';
import type { Selection } from './core/selection';
import type { MessageTasks } from './messageTasks';
import type { PackageIndex } from './packageIndex';
import type { SelectionStore } from './selectionStore';

export const TASK_TYPE = 'fracht';

export interface TaskRequest {
  readonly command: FrachtCommand;
  readonly workingDirectory: string;
  readonly extraArgs?: readonly string[];
  readonly selection?: Selection;
  readonly packageDirectory?: string;
}

export class FrachtTasks implements vscode.TaskProvider {
  constructor(
    private readonly program: () => string | undefined,
    private readonly packages: PackageIndex,
    private readonly selections: SelectionStore,
    private readonly messages: MessageTasks,
  ) {}

  provideTasks(): vscode.Task[] {
    const program = this.program();
    if (program === undefined || !vscode.workspace.isTrusted) {
      return [];
    }
    const several = this.packages.packages.length > 1;
    return this.packages.packages.flatMap((directory) =>
      TASK_COMMANDS.map((command) =>
        this.create(program, { command, workingDirectory: directory, packageDirectory: directory }, several),
      ),
    );
  }

  resolveTask(task: vscode.Task): vscode.Task | undefined {
    const program = this.program();
    const fields = readTaskDefinition(task.definition);
    if (program === undefined || fields === undefined || !vscode.workspace.isTrusted) {
      return undefined;
    }
    const folder = typeof task.scope === 'object' ? task.scope.uri.fsPath : undefined;
    const directory =
      fields.package === undefined
        ? this.packages.current
        : path.resolve(folder ?? this.packages.current ?? '', fields.package);
    if (directory === undefined) {
      return undefined;
    }
    const stored = this.selections.get(directory);
    const selection: Selection = {
      profile: fields.profile ?? stored.profile,
      ...((fields.target ?? stored.target) === undefined ? {} : { target: fields.target ?? stored.target }),
    };
    const resolved = this.execution(program, {
      command: fields.command,
      workingDirectory: directory,
      extraArgs: fields.args,
      selection,
    });
    return new vscode.Task(
      task.definition,
      task.scope ?? vscode.TaskScope.Workspace,
      task.name,
      TASK_TYPE,
      resolved,
      [],
    );
  }

  create(program: string, request: TaskRequest, withPackageName = false): vscode.Task {
    const info = taskCommandInfo(request.command);
    const directory = request.packageDirectory ?? request.workingDirectory;
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(directory));
    const definition = {
      type: TASK_TYPE,
      command: request.command,
      ...(request.extraArgs === undefined ? {} : { args: [...request.extraArgs] }),
      ...(request.packageDirectory === undefined || folder === undefined
        ? {}
        : { package: path.relative(folder.uri.fsPath, request.packageDirectory) || '.' }),
    };
    const name = withPackageName ? `${info.label} (${path.basename(directory)})` : info.label;
    const task = new vscode.Task(
      definition,
      folder ?? vscode.TaskScope.Workspace,
      name,
      TASK_TYPE,
      this.execution(program, request),
      [],
    );
    if (info.group === 'build') {
      task.group = vscode.TaskGroup.Build;
    } else if (info.group === 'test') {
      task.group = vscode.TaskGroup.Test;
    } else if (info.group === 'clean') {
      task.group = vscode.TaskGroup.Clean;
    }
    task.presentationOptions = {
      reveal: vscode.TaskRevealKind.Always,
      clear: true,
      panel: vscode.TaskPanelKind.Dedicated,
      // A program that `fracht run` starts may read what the user types.
      focus: request.command === 'run',
    };
    return task;
  }

  // A task of fracht commands with JSON messages that no command of its own stands for. A quiet one
  // does not open the terminal panel; its problems still reach the Problems view.
  createSteps(program: string, name: string, directory: string, steps: readonly RunStep[], quiet = false): vscode.Task {
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(directory));
    const task = new vscode.Task(
      { type: TASK_TYPE, command: 'build' },
      folder ?? vscode.TaskScope.Workspace,
      name,
      TASK_TYPE,
      this.messages.execution({ program, steps, workingDirectory: directory, packageDirectory: directory }),
      [],
    );
    task.group = vscode.TaskGroup.Build;
    task.presentationOptions = {
      reveal: quiet ? vscode.TaskRevealKind.Silent : vscode.TaskRevealKind.Always,
      clear: true,
      panel: vscode.TaskPanelKind.Dedicated,
    };
    return task;
  }

  // Build, test and lint read fracht's JSON messages; the problem matcher `$fracht` is left for
  // tasks of the user's own.
  private execution(program: string, request: TaskRequest): vscode.ProcessExecution | vscode.CustomExecution {
    const selection =
      request.selection ??
      (request.packageDirectory === undefined
        ? { profile: 'dev' as const }
        : this.selections.get(request.packageDirectory));
    const steps = messageSteps(request.command, selection, request.extraArgs, (process.env.NO_COLOR ?? '') === '');
    if (steps !== undefined) {
      return this.messages.execution({
        program,
        steps,
        workingDirectory: request.workingDirectory,
        packageDirectory: request.packageDirectory ?? request.workingDirectory,
      });
    }
    return new vscode.ProcessExecution(program, taskArgs(request.command, selection, request.extraArgs), {
      cwd: request.workingDirectory,
    });
  }
}

// Runs the task and waits for its end; the exit code, or undefined if it had none. It waits for
// the task to end, not only its process, so that the next task can start at once. A cancellation
// ends the task.
export async function executeAndWait(task: vscode.Task, token?: vscode.CancellationToken): Promise<number | undefined> {
  // A short process can end before executeTask resolves, so the listeners start first.
  const exitCodes = new Map<vscode.TaskExecution, number | undefined>();
  const ended: vscode.TaskExecution[] = [];
  let report: ((execution: vscode.TaskExecution) => void) | undefined;
  const listeners = [
    vscode.tasks.onDidEndTaskProcess((event) => {
      exitCodes.set(event.execution, event.exitCode);
    }),
    vscode.tasks.onDidEndTask((event) => {
      ended.push(event.execution);
      report?.(event.execution);
    }),
  ];
  try {
    const execution = await vscode.tasks.executeTask(task);
    if (token !== undefined) {
      listeners.push(
        token.onCancellationRequested(() => {
          execution.terminate();
        }),
      );
      if (token.isCancellationRequested) {
        execution.terminate();
      }
    }
    return await new Promise((resolve) => {
      report = (candidate): void => {
        if (candidate === execution) {
          resolve(exitCodes.get(execution));
        }
      };
      ended.forEach(report);
    });
  } finally {
    for (const listener of listeners) {
      listener.dispose();
    }
  }
}
