import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  GoogletestStream,
  parseResultJson,
  readCaseLines,
  type CaseResult,
  type StreamEvent,
} from '../../src/core/googletestResults';
import { GOOGLETEST_VERSIONS, googletestSample } from './samples';

function stream(text: string): { events: StreamEvent[]; reader: GoogletestStream } {
  const reader = new GoogletestStream();
  const events = text
    .split('\n')
    .map((line) => reader.line(line))
    .filter((event): event is StreamEvent => event !== undefined);
  return { events, reader };
}

function folder(version: string): string {
  return `/home/you/cxx${{ '1.8.1': '98', '1.12.1': '11', '1.16.0': '14', '1.18.0': '17' }[version] ?? ''}`;
}

for (const version of GOOGLETEST_VERSIONS) {
  test(`googletest ${version}: each test's result as it ends, from the colored output`, () => {
    const { events, reader } = stream(googletestSample(version, 'run.stdout'));
    const finished = events.filter((event) => event.kind === 'finished');
    assert.equal(events.filter((event) => event.kind === 'started').length, finished.length);
    assert.deepEqual(
      finished.filter((event) => event.outcome !== 'passed').map((event) => [event.name, event.outcome]),
      [
        ['Greeting.IsShort', 'failed'],
        ['Arithmetic.Adds', 'failed'],
        ...(version === '1.8.1' ? [] : [['Later.IsSkipped', 'skipped']]),
        ['Small/Parity.IsEven/1', 'failed'],
      ],
    );
    assert.ok(finished.every((event) => event.durationMilliseconds === 0));
    assert.equal(reader.interrupted(), undefined);

    const file = `${folder(version)}/tests/sample_test.cpp`;
    const short = finished.find((event) => event.name === 'Greeting.IsShort');
    assert.deepEqual(short?.output, ['greeting is Hello']);
    assert.deepEqual(short.findings, [
      {
        file,
        line: 19,
        message:
          'Expected equality of these values:\n  std::string("Hi")\n    Which is: "Hi"\n  greeting()\n    Which is: "Hello"',
        expected: '"Hi"',
        actual: '"Hello"',
      },
    ]);
    const adds = finished.find((event) => event.name === 'Arithmetic.Adds');
    assert.deepEqual(adds?.findings, [
      {
        file,
        line: 25,
        message: 'Value of: sum == 5\n  Actual: false\nExpected: true',
        expected: 'true',
        actual: 'false',
      },
      {
        file,
        line: 26,
        message: 'Expected equality of these values:\n  5\n  sum\n    Which is: 4\ntwo and two',
        expected: '5',
        actual: '4',
      },
    ]);
    const parity = finished.find((event) => event.name === 'Small/Parity.IsEven/1');
    assert.equal(parity?.findings[0]?.line, 46);
    if (version !== '1.8.1') {
      const skipped = finished.find((event) => event.name === 'Later.IsSkipped');
      assert.deepEqual(skipped?.findings, [{ file, line: 94, message: 'not yet' }]);
    }
  });

  test(`googletest ${version}: a crash fails the test that ran, and the rest is not reached`, () => {
    const { events, reader } = stream(googletestSample(version, 'crash.stdout'));
    const finished = events.filter((event) => event.kind === 'finished').map((event) => event.name);
    assert.ok(!finished.includes('Crash.Aborts'));
    assert.ok(!finished.some((name) => name.startsWith('Small/Parity')));
    assert.deepEqual(reader.interrupted(), { name: 'Crash.Aborts', findings: [], output: ['about to crash'] });
    assert.equal(reader.interrupted(), undefined);
  });

  test(`googletest ${version}: the result file gives the same results`, () => {
    const parsed = parseResultJson(googletestSample(version, 'run.json'));
    assert.ok(parsed.ok);
    const { events } = stream(googletestSample(version, 'run.stdout'));
    // googletest 1.12.1 leaves the reason of a skip out of the file.
    const failures = (result: CaseResult): unknown[] =>
      result.outcome === 'failed' ? result.findings.map((f) => [f.file, f.line, f.message]) : [];
    const fromStream = events.flatMap((event) =>
      event.kind === 'finished' ? [[event.name, event.outcome, failures(event)]] : [],
    );
    const fromFile = parsed.results.map((result) => [result.name, result.outcome, failures(result)]);
    assert.deepEqual(
      [...fromFile].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      [...fromStream].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    assert.ok(!parsed.results.some((result) => result.name.includes('DISABLED_')));
  });

  test(`googletest ${version}: a filtered run reports only what it ran`, () => {
    const { events } = stream(googletestSample(version, 'filtered.stdout'));
    assert.deepEqual(
      events.flatMap((event) => (event.kind === 'finished' ? [event.name] : [])),
      ['Arithmetic.Adds', 'Sizes/0.AtLeastOne', 'Sizes/1.AtLeastOne', 'Sizes/2.AtLeastOne', 'Small/Parity.IsEven/1'],
    );
  });
}

test('the summary at the end does not report a test again', () => {
  const { events } = stream(
    '[ RUN      ] A.B\n[  FAILED  ] A.B (3 ms)\n[  FAILED  ] 1 test, listed below:\n[  FAILED  ] A.B\n',
  );
  assert.deepEqual(
    events.map((event) => event.kind),
    ['started', 'finished'],
  );
});

test('an exception has no place', () => {
  assert.deepEqual(
    readCaseLines(['unknown file: Failure', 'C++ exception with description "boom" thrown in the test body.']).findings,
    [{ message: 'C++ exception with description "boom" thrown in the test body.' }],
  );
});

test('a result file that does not fit is a typed error', () => {
  assert.deepEqual(parseResultJson('{"testsuites": [{"name": "A"}]}'), {
    ok: false,
    problem: 'the results of googletest cannot be read: `testsuites[0].testsuite` is missing',
  });
});

test('durations in the result file are seconds', () => {
  const parsed = parseResultJson(
    '{"testsuites": [{"name": "A", "testsuite": [{"name": "B", "status": "RUN", "time": "0.25s"}]}]}',
  );
  assert.ok(parsed.ok);
  assert.equal(parsed.results[0]?.durationMilliseconds, 250);
});
