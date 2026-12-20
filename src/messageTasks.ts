import type { ChildProcess } from 'node:child_process';
import * as vscode from 'vscode';
import { describeCommand } from './core/command';
import { parseMessageLine, terminalText } from './core/buildMessages';
import type { RunStep } from './core/frachtCommands';
import { RunReport } from './core/problems';
import { commandLine, LineBuffer, terminalLines } from './core/terminalOutput';
import type { BuildProblems } from './buildProblems';
import { startGroup, stopGroup } from './process';

export interface MessageRun {
  readonly program: string;
  readonly steps: readonly RunStep[];
  readonly workingDirectory: string;
  readonly packageDirectory: string;
}

// Ctrl+C in the terminal of the task.
const INTERRUPT = '\x03';
const INTERRUPTED_EXIT_CODE = 130;
const TRANSCRIPT_LIMIT = 64 * 1024;

// Runs the tasks whose problems come from fracht's JSON messages, each in a pseudoterminal of its
// own, so that they stay tasks: in the task list, stoppable, and usable from tasks.json.
export class MessageTasks implements vscode.Disposable {
  private readonly running = new Set<MessageTerminal>();
  private transcript = '';

  constructor(
    private readonly log: vscode.LogOutputChannel,
    private readonly problems: BuildProblems,
    private readonly checkedLive: (file: string) => boolean,
  ) {}

  execution(run: MessageRun): vscode.CustomExecution {
    return new vscode.CustomExecution(() => {
      this.transcript = '';
      const terminal = new MessageTerminal(
        run,
        this.log,
        this.problems,
        this.checkedLive,
        (text) => {
          this.transcript = (this.transcript + text).slice(-TRANSCRIPT_LIMIT);
        },
        (ended) => {
          this.running.delete(ended);
        },
      );
      this.running.add(terminal);
      return Promise.resolve(terminal);
    });
  }

  // What the latest of these tasks wrote to its terminal, for the integration tests.
  get lastOutput(): string {
    return this.transcript;
  }

  // Also when the window closes: fracht and its compilers do not outlive it.
  dispose(): void {
    for (const terminal of this.running) {
      terminal.stop();
    }
    this.running.clear();
  }
}

class MessageTerminal implements vscode.Pseudoterminal {
  private readonly written = new vscode.EventEmitter<string>();
  private readonly closed = new vscode.EventEmitter<number>();
  private readonly color = (process.env.NO_COLOR ?? '') === '';
  private child: ChildProcess | undefined;
  private stopped = false;

  readonly onDidWrite = this.written.event;
  readonly onDidClose = this.closed.event;

  constructor(
    private readonly run: MessageRun,
    private readonly log: vscode.LogOutputChannel,
    private readonly problems: BuildProblems,
    private readonly checkedLive: (file: string) => boolean,
    transcribe: (text: string) => void,
    private readonly ended: (terminal: MessageTerminal) => void,
  ) {
    this.onDidWrite(transcribe);
  }

  open(): void {
    this.start(0);
  }

  close(): void {
    this.stop();
    this.ended(this);
  }

  handleInput(data: string): void {
    if (data.includes(INTERRUPT) && !this.stopped) {
      this.write('^C\n');
      this.stop();
      this.finish(INTERRUPTED_EXIT_CODE);
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.child !== undefined) {
      stopGroup(this.child);
    }
  }

  private write(text: string): void {
    this.written.fire(terminalLines(text, this.color));
  }

  private finish(exitCode: number): void {
    this.closed.fire(exitCode);
    this.written.dispose();
    this.closed.dispose();
    this.ended(this);
  }

  private start(index: number): void {
    const step = this.run.steps[index];
    if (step === undefined || this.stopped) {
      return;
    }
    const command = { program: this.run.program, args: step.args };
    this.log.info(`Running ${describeCommand(command)} in ${this.run.workingDirectory}`);
    this.written.fire(commandLine(['fracht', ...step.args], this.color));
    const report =
      step.messages === undefined
        ? undefined
        : new RunReport({ ...step.messages, directory: this.run.workingDirectory, checkedLive: this.checkedLive });
    const child = startGroup(command, this.run.workingDirectory, step.environment);
    this.child = child;
    const stdout = new LineBuffer();
    const stderr = new LineBuffer();
    const readLine = (line: string): void => {
      if (report === undefined) {
        this.write(`${line}\n`);
      } else {
        this.message(line, report);
      }
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout.push(chunk).forEach(readLine);
    });
    child.stderr.on('data', (chunk: string) => {
      for (const line of stderr.push(chunk)) {
        this.write(`${line}\n`);
      }
    });
    let done = false;
    const end = (exitCode: number): void => {
      if (done) {
        return;
      }
      done = true;
      stdout.end().forEach(readLine);
      for (const line of stderr.end()) {
        this.write(`${line}\n`);
      }
      if (report !== undefined) {
        if (!report.complete) {
          this.log.info('fracht ended before it reported the end of the build; the problems it reported are added.');
        }
        this.problems.finish(this.run.packageDirectory, report);
      }
      if (this.stopped) {
        return;
      }
      if (exitCode === 0 && index + 1 < this.run.steps.length) {
        this.start(index + 1);
      } else {
        this.finish(exitCode);
      }
    };
    child.on('error', (error) => {
      this.log.error(`${describeCommand(command)} could not be started: ${error.message}`);
      this.write(
        `error: fracht could not be started: ${error.message}\n  check the setting fracht.path, or that fracht is in PATH\n`,
      );
      end(1);
    });
    child.on('close', (code, signal) => {
      if (signal !== null) {
        this.log.info(`fracht ended by signal ${signal}.`);
      }
      end(code ?? 1);
    });
  }

  private message(line: string, report: RunReport): void {
    if (line.trim() === '') {
      return;
    }
    const message = parseMessageLine(line);
    if (message.reason === 'not-understood') {
      this.log.warn(`A line from fracht is not a JSON message (${message.problem}): ${line}`);
    }
    const text = terminalText(message);
    if (text !== undefined) {
      this.write(text);
    }
    report.accept(message);
  }
}
