import { quoteForDisplay } from './command';

export type SplitResult =
  { readonly ok: true; readonly args: string[] } | { readonly ok: false; readonly problem: string };

// The words of a line as a POSIX shell would split it, with its quotes and backslashes, but
// without expanding anything: `$HOME` and `*` stay as they are, since no shell runs the program.
export function splitArguments(text: string): SplitResult {
  const args: string[] = [];
  let word = '';
  let inWord = false;
  let index = 0;
  const next = (): string | undefined => text[index++];
  for (let char = next(); char !== undefined; char = next()) {
    if (char === "'") {
      const end = text.indexOf("'", index);
      if (end < 0) {
        return { ok: false, problem: "A ' is not closed." };
      }
      word += text.slice(index, end);
      index = end + 1;
      inWord = true;
    } else if (char === '"') {
      inWord = true;
      for (;;) {
        const inner = next();
        if (inner === undefined) {
          return { ok: false, problem: 'A " is not closed.' };
        }
        if (inner === '"') {
          break;
        }
        const escaped = inner === '\\' ? text[index] : undefined;
        if (escaped === '"' || escaped === '\\') {
          word += escaped;
          index++;
        } else {
          word += inner;
        }
      }
    } else if (char === '\\') {
      const escaped = next();
      if (escaped === undefined) {
        return { ok: false, problem: 'A \\ at the end escapes nothing.' };
      }
      word += escaped;
      inWord = true;
    } else if (/\s/.test(char)) {
      if (inWord) {
        args.push(word);
      }
      word = '';
      inWord = false;
    } else {
      word += char;
      inWord = true;
    }
  }
  if (inWord) {
    args.push(word);
  }
  return { ok: true, args };
}

export function joinArguments(args: readonly string[]): string {
  return args.map(quoteForDisplay).join(' ');
}

export function readArguments(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}
