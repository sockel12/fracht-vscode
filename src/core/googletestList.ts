import { JsonObject, JsonShapeError, parseJson } from './json';

// One test as googletest names it: `<suite>.<name>`. For a typed test the suite ends in `/<index>`,
// for a value-parameterized one the name does, and an instantiation puts `<prefix>/` before the suite.
export interface TestCase {
  readonly suite: string;
  readonly name: string;
  readonly file?: string;
  // Counted from 1, as googletest counts.
  readonly line?: number;
  readonly typeParam?: string;
  readonly valueParam?: string;
}

export interface TestSuite {
  readonly name: string;
  readonly typeParam?: string;
  readonly cases: readonly TestCase[];
}

export type TestList = readonly TestSuite[];

export function fullName(test: Pick<TestCase, 'suite' | 'name'>): string {
  return `${test.suite}.${test.name}`;
}

// googletest's own rule: a suite or a test whose name matches `DISABLED_*:*/DISABLED_*` is skipped
// unless --gtest_also_run_disabled_tests is given.
function disabledName(name: string): boolean {
  return name.startsWith('DISABLED_') || name.includes('/DISABLED_');
}

export function isDisabled(test: Pick<TestCase, 'suite' | 'name'>): boolean {
  return disabledName(test.suite) || disabledName(test.name);
}

export function allCases(list: TestList): TestCase[] {
  return list.flatMap((suite) => suite.cases);
}

export type ListResult =
  { readonly ok: true; readonly list: TestList } | { readonly ok: false; readonly problem: string };

// What `--gtest_list_tests --gtest_output=json:<file>` writes to the file: every googletest that
// fracht embeds (1.8.1 to 1.18.0) gives each test its file and line there.
export function parseListJson(text: string): ListResult {
  try {
    const root = JsonObject.from(parseJson(text), '');
    return { ok: true, list: root.array('testsuites', readSuite) };
  } catch (error) {
    if (error instanceof JsonShapeError) {
      return { ok: false, problem: `the list of tests cannot be read: ${error.message}` };
    }
    throw error;
  }
}

function readSuite(value: unknown, location: string): TestSuite {
  const suite = JsonObject.from(value, location);
  const name = suite.string('name');
  const cases = suite.array('testsuite', (item, at) => readCase(name, item, at));
  const typeParam = cases.find((test) => test.typeParam !== undefined)?.typeParam;
  return { name, cases, ...(typeParam === undefined ? {} : { typeParam }) };
}

function readCase(suite: string, value: unknown, location: string): TestCase {
  const test = JsonObject.from(value, location);
  const file = test.optionalString('file');
  const line = test.optionalInteger('line');
  const typeParam = test.optionalString('type_param');
  const valueParam = test.optionalString('value_param');
  return {
    suite,
    name: test.string('name'),
    ...(file === undefined || file === '' ? {} : { file }),
    ...(line === undefined || line < 1 ? {} : { line }),
    ...(typeParam === undefined ? {} : { typeParam }),
    ...(valueParam === undefined ? {} : { valueParam }),
  };
}

const SUITE_LINE = /^(\S+)\.(?:\s+#\s*TypeParam = (.*))?$/;
const CASE_LINE = /^ {2}(\S+?)(?:\s+#\s*GetParam\(\) = (.*))?$/;

// What `--gtest_list_tests` prints, for a test program that writes no JSON file: the names only.
// Lines before the first suite, such as `Running main() from gmock_main.cc`, are not part of it.
export function parseListText(text: string): TestList {
  const suites: { name: string; typeParam?: string; cases: TestCase[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const suite = SUITE_LINE.exec(line);
    if (suite !== null) {
      const typeParam = suite[2];
      suites.push({ name: suite[1] ?? '', ...(typeParam === undefined ? {} : { typeParam }), cases: [] });
      continue;
    }
    const test = CASE_LINE.exec(line);
    const current = suites.at(-1);
    if (test !== null && current !== undefined) {
      const valueParam = test[2];
      current.cases.push({
        suite: current.name,
        name: test[1] ?? '',
        ...(current.typeParam === undefined ? {} : { typeParam: current.typeParam }),
        ...(valueParam === undefined ? {} : { valueParam }),
      });
    }
  }
  return suites;
}
