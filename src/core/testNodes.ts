import { fullName, isDisabled, type TestList } from './googletestList';

// An item of the Testing view: a package, one of its test programs, a suite or a test of a
// googletest program.
export type TestNode =
  | { readonly kind: 'package'; readonly directory: string }
  | { readonly kind: 'program'; readonly directory: string; readonly program: string }
  | { readonly kind: 'suite'; readonly directory: string; readonly program: string; readonly suite: string }
  | {
      readonly kind: 'case';
      readonly directory: string;
      readonly program: string;
      readonly suite: string;
      readonly name: string;
    };

export function testId(node: TestNode): string {
  switch (node.kind) {
    case 'package':
      return JSON.stringify([node.kind, node.directory]);
    case 'program':
      return JSON.stringify([node.kind, node.directory, node.program]);
    case 'suite':
      return JSON.stringify([node.kind, node.directory, node.program, node.suite]);
    case 'case':
      return JSON.stringify([node.kind, node.directory, node.program, node.suite, node.name]);
  }
}

export function parseTestId(id: string): TestNode | undefined {
  let value: unknown;
  try {
    value = JSON.parse(id);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value) || !value.every((part): part is string => typeof part === 'string')) {
    return undefined;
  }
  const [kind, directory, program, suite, name] = value;
  if (directory === undefined) {
    return undefined;
  }
  switch (kind) {
    case 'package':
      return value.length === 2 ? { kind, directory } : undefined;
    case 'program':
      return value.length === 3 && program !== undefined ? { kind, directory, program } : undefined;
    case 'suite':
      return value.length === 4 && program !== undefined && suite !== undefined
        ? { kind, directory, program, suite }
        : undefined;
    case 'case':
      return value.length === 5 && program !== undefined && suite !== undefined && name !== undefined
        ? { kind, directory, program, suite, name }
        : undefined;
    default:
      return undefined;
  }
}

function covers(node: TestNode, directory: string, program: string, suite?: string, name?: string): boolean {
  if (node.directory !== directory) {
    return false;
  }
  switch (node.kind) {
    case 'package':
      return true;
    case 'program':
      return node.program === program;
    case 'suite':
      return node.program === program && node.suite === suite;
    case 'case':
      return node.program === program && node.suite === suite && node.name === name;
  }
}

// What a run of one test program covers: all of it, as `fracht test --test <name>` would run it, or
// some of its tests by full name.
export type ProgramChoice = { readonly kind: 'all' } | { readonly kind: 'some'; readonly names: ReadonlySet<string> };

// Which tests of a program a request chooses. A package, program or suite brings the tests that
// googletest runs by default; a disabled test runs only when it is chosen by itself.
export function chooseCases(
  directory: string,
  program: string,
  list: TestList | undefined,
  include: readonly TestNode[],
  exclude: readonly TestNode[],
): ProgramChoice | undefined {
  const touches = (node: TestNode): boolean =>
    node.directory === directory && (node.kind === 'package' || node.program === program);
  const wholeProgram = (node: TestNode): boolean => node.kind === 'package' || node.kind === 'program';
  const whole = include.some((node) => wholeProgram(node) && touches(node));
  const excluded = exclude.filter(touches);
  if (excluded.some(wholeProgram)) {
    return undefined;
  }
  if (whole && excluded.length === 0) {
    return { kind: 'all' };
  }
  if (list === undefined) {
    return whole ? { kind: 'all' } : undefined;
  }
  const names = new Set<string>();
  for (const suite of list) {
    for (const test of suite.cases) {
      const included = include.some((node) =>
        node.kind === 'case'
          ? covers(node, directory, program, test.suite, test.name)
          : !isDisabled(test) && covers(node, directory, program, test.suite, test.name),
      );
      const excluded = exclude.some((node) => covers(node, directory, program, test.suite, test.name));
      if (included && !excluded) {
        names.add(fullName(test));
      }
    }
  }
  return names.size === 0 ? undefined : { kind: 'some', names };
}
