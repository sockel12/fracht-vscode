import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allCases, fullName, isDisabled, parseListJson, parseListText } from '../../src/core/googletestList';
import { GOOGLETEST_VERSIONS, googletestSample } from './samples';

const NAMES = [
  'Greeting.SaysHello',
  'Greeting.IsShort',
  'Greeting.DISABLED_Later',
  'Arithmetic.Adds',
  'Arithmetic.Multiplies',
  'Counter.StartsAtZero',
  'Sizes/0.AtLeastOne',
  'Sizes/1.AtLeastOne',
  'Sizes/2.AtLeastOne',
  'Numbers/Shapes/0.IsDefaultConstructible',
  'Numbers/Shapes/1.IsDefaultConstructible',
  'Numbers/Shapes/2.IsDefaultConstructible',
];
const LATER = ['Later.IsSkipped'];
const REST = [
  'Slow.TakesItsTime',
  'Crash.Aborts',
  'Small/Parity.IsEven/0',
  'Small/Parity.IsEven/1',
  'Small/Parity.IsEven/2',
];

function expectedNames(version: string): string[] {
  // GTEST_SKIP came with googletest 1.10.
  return version === '1.8.1' ? [...NAMES, ...REST] : [...NAMES, ...LATER, ...REST];
}

for (const version of GOOGLETEST_VERSIONS) {
  test(`googletest ${version}: the JSON list names every test with its file and line`, () => {
    const parsed = parseListJson(googletestSample(version, 'list-json.json'));
    assert.ok(parsed.ok);
    const cases = allCases(parsed.list);
    assert.deepEqual(cases.map(fullName), expectedNames(version));
    const file = `/home/you/cxx${version === '1.8.1' ? '98' : version === '1.12.1' ? '11' : version === '1.16.0' ? '14' : '17'}/tests/sample_test.cpp`;
    assert.ok(cases.every((test) => test.file === file));
    assert.deepEqual(cases[0], { suite: 'Greeting', name: 'SaysHello', file, line: 13 });
    assert.deepEqual(
      cases.find((test) => test.name === 'IsEven/1'),
      { suite: 'Small/Parity', name: 'IsEven/1', file, line: 45, valueParam: '3' },
    );
    assert.deepEqual(
      cases.find((test) => test.suite === 'Numbers/Shapes/2'),
      { suite: 'Numbers/Shapes/2', name: 'IsDefaultConstructible', file, line: 78, typeParam: 'long' },
    );
    assert.equal(parsed.list.find((suite) => suite.name === 'Sizes/1')?.typeParam, 'int');
  });

  test(`googletest ${version}: the plain list gives the same names, without places`, () => {
    const list = parseListText(googletestSample(version, 'list.stdout'));
    const cases = allCases(list);
    assert.deepEqual(cases.map(fullName), expectedNames(version));
    assert.deepEqual(
      cases.find((test) => test.name === 'IsEven/2'),
      { suite: 'Small/Parity', name: 'IsEven/2', valueParam: '4' },
    );
    assert.deepEqual(
      cases.find((test) => test.suite === 'Sizes/0'),
      { suite: 'Sizes/0', name: 'AtLeastOne', typeParam: 'char' },
    );
  });
}

test('a list that is not googletest JSON is a typed error', () => {
  assert.deepEqual(parseListJson('{"testsuites": 3}'), {
    ok: false,
    problem: 'the list of tests cannot be read: `testsuites` is the number 3, not a list',
  });
  assert.equal(parseListJson('not json').ok, false);
});

test('lines before the first suite are not tests', () => {
  assert.deepEqual(parseListText('Running main() from gmock_main.cc\n  Stray\nA.\n  B\n'), [
    { name: 'A', cases: [{ suite: 'A', name: 'B' }] },
  ]);
});

test('disabled is googletest rule for the suite and the test', () => {
  assert.equal(isDisabled({ suite: 'Greeting', name: 'DISABLED_Later' }), true);
  assert.equal(isDisabled({ suite: 'DISABLED_Greeting', name: 'Later' }), true);
  assert.equal(isDisabled({ suite: 'Small/DISABLED_Parity', name: 'IsEven/0' }), true);
  assert.equal(isDisabled({ suite: 'Greeting', name: 'Later_DISABLED_' }), false);
});
