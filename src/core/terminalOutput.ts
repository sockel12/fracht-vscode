const RESET = '\x1b[0m';
const COLORS: Readonly<Record<string, string>> = {
  error: '\x1b[1;31m',
  'fatal error': '\x1b[1;31m',
  warning: '\x1b[1;35m',
  note: '\x1b[1;36m',
};

// `path:line[:column]: severity:` of a compiler or clang-tidy, or fracht's own `severity:` at the start.
const SEVERITY = /^((?:.+?:\d+(?::\d+)?: )?)(fatal error|error|warning|note)(:)/;

// Text for a pseudoterminal: lines end in CR LF, and the severity words get the colors that
// compilers and fracht use in a terminal, which they leave out when they write to a pipe.
export function terminalLines(text: string, color: boolean): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!color) {
        return line;
      }
      return line.replace(
        SEVERITY,
        (_match, prefix: string, severity: string, colon: string) =>
          `${prefix}${COLORS[severity] ?? ''}${severity}${colon}${RESET}`,
      );
    })
    .join('\r\n');
}

// A header line for each command the task runs, dimmed so that it stands apart from the output.
export function commandLine(words: readonly string[], color: boolean): string {
  const text = `> ${words.join(' ')}`;
  return color ? `\x1b[2m${text}${RESET}\r\n` : `${text}\r\n`;
}

// Splits a stream into whole lines; the rest waits for more, or for the end of the stream.
export class LineBuffer {
  private rest = '';

  push(chunk: string): string[] {
    const lines = (this.rest + chunk).split('\n');
    this.rest = lines.pop() ?? '';
    return lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  }

  end(): string[] {
    const rest = this.rest;
    this.rest = '';
    return rest === '' ? [] : [rest];
  }
}
