import { readFileSync } from 'node:fs';
import * as path from 'node:path';

// What fracht 0.4.0 printed with --message-format json on macOS: Apple clang 21, GCC 16 (the
// `-gcc` samples) and clang-tidy 23. Written by scripts/message-samples.mjs.
export const SAMPLES = path.join(__dirname, '..', '..', '..', 'test', 'fake-fracht', 'samples');

export function sample(name: string): string[] {
  return readFileSync(path.join(SAMPLES, `${name}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line !== '');
}
