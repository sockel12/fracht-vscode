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

// What test programs with each googletest that fracht 0.4.0 embeds printed on macOS (Apple clang
// 21). Written by scripts/googletest-samples.mjs; the package directory became /home/you/cxx<std>.
export const GOOGLETEST_VERSIONS = ['1.8.1', '1.12.1', '1.16.0', '1.18.0'] as const;

export function googletestSample(version: string, file: string): string {
  return readFileSync(path.join(SAMPLES, '..', 'googletest', version, file), 'utf8');
}
