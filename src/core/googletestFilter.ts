import { fullName, isDisabled, type TestCase, type TestList } from './googletestList';

// One argument stays well below Linux's limit of 128 KiB per argument, and leaves room for the
// environment within macOS's limit of 1 MiB for both together.
export const FILTER_LIMIT = 64 * 1024;

export const ALSO_RUN_DISABLED = '--gtest_also_run_disabled_tests';

// googletest has no escape in a filter: `:` separates patterns, `-` starts the negative ones, `*`
// and `?` are wildcards. Names are C++ identifiers with `/` and digits, so these do not occur in
// practice; should one occur, `?` matches it and any other single character.
function pattern(text: string): string {
  return text.replace(/[*?:-]/g, '?');
}

// The patterns that select exactly `chosen` among `list` when `runnable` are the tests googletest
// would run: a whole suite as `<suite>.*`, else each test by its name.
function patterns(list: TestList, chosen: ReadonlySet<string>, runnable: (test: TestCase) => boolean): string[] {
  return list.flatMap((suite) => {
    const candidates = suite.cases.filter(runnable);
    const picked = candidates.filter((test) => chosen.has(fullName(test)));
    if (picked.length === 0) {
      return [];
    }
    if (picked.length === candidates.length) {
      return [`${pattern(suite.name)}.*`];
    }
    return picked.map((test) => pattern(fullName(test)));
  });
}

function filterArgument(positive: readonly string[], negative: readonly string[] = []): string {
  return `--gtest_filter=${positive.join(':')}${negative.length === 0 ? '' : `-${negative.join(':')}`}`;
}

function fits(argument: string, limit: number): boolean {
  return Buffer.byteLength(argument, 'utf8') <= limit;
}

// The arguments for each start of the test program that runs `chosen`, by full name: usually one
// start, with no filter when that runs the same. A selection whose filter would be too long for a
// command line is split over several starts.
export function filterRuns(list: TestList, chosen: ReadonlySet<string>, limit = FILTER_LIMIT): string[][] {
  const cases = list.flatMap((suite) => suite.cases).filter((test) => chosen.has(fullName(test)));
  if (cases.length === 0) {
    return [];
  }
  const alsoDisabled = cases.some(isDisabled);
  const runnable = (test: TestCase): boolean => alsoDisabled || !isDisabled(test);
  const extra = alsoDisabled ? [ALSO_RUN_DISABLED] : [];
  const everything = list.flatMap((suite) => suite.cases).filter(runnable);
  if (everything.every((test) => chosen.has(fullName(test)))) {
    return [extra];
  }
  const positive = patterns(list, chosen, runnable);
  const included = filterArgument(positive);
  if (fits(included, limit)) {
    return [[included, ...extra]];
  }
  const others = new Set(everything.map(fullName).filter((name) => !chosen.has(name)));
  const excluded = filterArgument(['*'], patterns(list, others, runnable));
  if (fits(excluded, limit)) {
    return [[excluded, ...extra]];
  }
  const runs: string[][] = [];
  let batch: string[] = [];
  for (const item of positive) {
    if (batch.length > 0 && !fits(filterArgument([...batch, item]), limit)) {
      runs.push([filterArgument(batch), ...extra]);
      batch = [];
    }
    batch.push(item);
  }
  runs.push([filterArgument(batch), ...extra]);
  return runs;
}
