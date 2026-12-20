// The one place of the regular expression that the problem matcher `$fracht` in package.json uses.
// A unit test checks that package.json carries exactly this text.
export const COMPILER_MESSAGE_PATTERN = '^(.+?):(\\d+):(?:(\\d+):)? (?:fatal )?(error|warning|note): (.*)$';

export interface CompilerMessage {
  readonly file: string;
  readonly line: number;
  readonly column?: number;
  readonly severity: 'error' | 'warning' | 'note';
  readonly message: string;
}

const PATTERN = new RegExp(COMPILER_MESSAGE_PATTERN);

export function parseCompilerMessage(line: string): CompilerMessage | undefined {
  const match = PATTERN.exec(line);
  if (match === null) {
    return undefined;
  }
  const [, file, lineNumber, column, severity, message] = match;
  if (file === undefined || lineNumber === undefined || message === undefined) {
    return undefined;
  }
  if (severity !== 'error' && severity !== 'warning' && severity !== 'note') {
    return undefined;
  }
  return {
    file,
    line: Number(lineNumber),
    ...(column === undefined ? {} : { column: Number(column) }),
    severity,
    message,
  };
}
