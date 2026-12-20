import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALSO_RUN_DISABLED, filterRuns } from '../../src/core/googletestFilter';
import { parseListJson, type TestList } from '../../src/core/googletestList';
import { selected } from '../fake-fracht/googletest';
import { googletestSample } from './samples';

function list(version = '1.18.0'): TestList {
  const parsed = parseListJson(googletestSample(version, 'list-json.json'));
  assert.ok(parsed.ok);
  return parsed.list;
}

const names = (...chosen: string[]): Set<string> => new Set(chosen);

test('one test, by its name', () => {
  assert.deepEqual(filterRuns(list(), names('Greeting.IsShort')), [['--gtest_filter=Greeting.IsShort']]);
});

test('a whole suite as <suite>.*; a disabled test of it is not needed for that', () => {
  assert.deepEqual(filterRuns(list(), names('Greeting.SaysHello', 'Greeting.IsShort')), [
    ['--gtest_filter=Greeting.*'],
  ]);
});

test('a parameterized instantiation and a typed suite keep their slashes', () => {
  assert.deepEqual(
    filterRuns(
      list(),
      names('Small/Parity.IsEven/0', 'Small/Parity.IsEven/1', 'Small/Parity.IsEven/2', 'Sizes/1.AtLeastOne'),
    ),
    [['--gtest_filter=Sizes/1.*:Small/Parity.*']],
  );
  assert.deepEqual(filterRuns(list(), names('Small/Parity.IsEven/1')), [['--gtest_filter=Small/Parity.IsEven/1']]);
});

test('several tests of several suites', () => {
  assert.deepEqual(filterRuns(list(), names('Arithmetic.Adds', 'Counter.StartsAtZero', 'Greeting.IsShort')), [
    ['--gtest_filter=Greeting.IsShort:Arithmetic.Adds:Counter.*'],
  ]);
});

test('everything googletest runs anyway needs no filter; nothing chosen, no run', () => {
  const all = list().flatMap((suite) => suite.cases.map((test) => `${test.suite}.${test.name}`));
  assert.deepEqual(filterRuns(list(), new Set(all.filter((name) => !name.includes('DISABLED_')))), [[]]);
  assert.deepEqual(filterRuns(list(), names()), []);
});

test('a disabled test chosen by itself runs with --gtest_also_run_disabled_tests, and alone', () => {
  assert.deepEqual(filterRuns(list(), names('Greeting.DISABLED_Later')), [
    ['--gtest_filter=Greeting.DISABLED_Later', ALSO_RUN_DISABLED],
  ]);
  assert.deepEqual(filterRuns(list(), names('Greeting.DISABLED_Later', 'Greeting.SaysHello')), [
    ['--gtest_filter=Greeting.SaysHello:Greeting.DISABLED_Later', ALSO_RUN_DISABLED],
  ]);
});

test('the characters of the filter syntax in a name become ?', () => {
  const odd: TestList = [
    {
      name: 'A-B',
      cases: [
        { suite: 'A-B', name: 'x:y' },
        { suite: 'A-B', name: 'z' },
      ],
    },
  ];
  assert.deepEqual(filterRuns(odd, names('A-B.x:y')), [['--gtest_filter=A?B.x?y']]);
});

const many: TestList = [
  {
    name: 'Many',
    cases: Array.from({ length: 2000 }, (_, index) => ({
      suite: 'Many',
      name: `Case${String(index).padStart(4, '0')}`,
    })),
  },
];

test('a long selection becomes the shorter negative filter', () => {
  const chosen = new Set(many[0]?.cases.slice(1).map((test) => `Many.${test.name}`));
  assert.deepEqual(filterRuns(many, chosen, 1000), [['--gtest_filter=*-Many.Case0000']]);
});

test('a selection too long either way is split over several starts, each within the limit', () => {
  const chosen = new Set(many[0]?.cases.filter((_, index) => index % 2 === 0).map((test) => `Many.${test.name}`));
  const runs = filterRuns(many, chosen, 4096);
  assert.ok(runs.length > 1);
  assert.ok(runs.every(([filter]) => filter !== undefined && Buffer.byteLength(filter) <= 4096));
  const covered = runs.flatMap(([filter]) => (filter ?? '').slice('--gtest_filter='.length).split(':'));
  assert.deepEqual(new Set(covered), chosen);
});

// The fake test program applies a filter as googletest does; the real one ran this filter for the
// sample `filtered`.
test('the filter of the sample selects what the real googletest ran', () => {
  const filter = 'Small/Parity.IsEven/1:Sizes/*.AtLeastOne:Arithmetic.*-Arithmetic.Multiplies';
  const ran = list()
    .flatMap((suite) => suite.cases.map((test) => `${test.suite}.${test.name}`))
    .filter((name) => selected(name, filter));
  assert.deepEqual(ran, [
    'Arithmetic.Adds',
    'Sizes/0.AtLeastOne',
    'Sizes/1.AtLeastOne',
    'Sizes/2.AtLeastOne',
    'Small/Parity.IsEven/1',
  ]);
  const real = googletestSample('1.18.0', 'filtered.stdout');
  for (const name of ran) {
    assert.ok(real.includes(`[ RUN      ] \x1b[m${name}\n`), name);
  }
  assert.ok(!real.includes('[ RUN      ] \x1b[mArithmetic.Multiplies'));
});
