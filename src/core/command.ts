export interface Command {
  readonly program: string;
  readonly args: readonly string[];
}

export function describeCommand(command: Command): string {
  return [command.program, ...command.args].map(quoteForDisplay).join(' ');
}

export function quoteForDisplay(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
}
