import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseMessageLine, type CompilerMessage, type FrachtMessage } from '../../src/core/buildMessages';
import {
  compilerProblem,
  frachtProblem,
  ProblemSets,
  RunReport,
  type ProblemKind,
  type RunOptions,
} from '../../src/core/problems';
import { sample } from './samples';

function compilerMessages(name: string): CompilerMessage[] {
  return sample(name)
    .map(parseMessageLine)
    .filter((message): message is CompilerMessage => message.reason === 'compiler-message');
}

const BUILD: RunOptions = {
  kind: 'build',
  source: 'fracht build',
  directory: '/home/you/warn',
  checkedLive: () => false,
};
const LINT: RunOptions = { ...BUILD, kind: 'lint', source: 'clang-tidy' };

function run(name: string, options: RunOptions = BUILD, lines?: number): RunReport {
  const report = new RunReport(options);
  sample(name)
    .slice(0, lines)
    .map(parseMessageLine)
    .forEach((message) => {
      report.accept(message);
    });
  return report;
}

function summary(sets: ProblemSets, kind: ProblemKind): string[] {
  return [...sets.byFile(kind).values()]
    .flat()
    .map((p) => `${p.location.file}:${String(p.location.line)}:${String(p.location.character)} ${p.message}`)
    .sort();
}

describe('compilerProblem', () => {
  test('places count from 0, the flag is the code, notes with a place are related information', () => {
    const [error] = compilerMessages('template-error');
    assert.ok(error !== undefined);
    assert.deepEqual(compilerProblem(error, 'fracht build', '/home/you/shapes'), {
      location: { file: '/home/you/shapes/include/shapes/measure.hpp', line: 6, character: 17 },
      severity: 'error',
      message: "no member named 'size' in 'Point'",
      source: 'fracht build',
      related: [
        {
          location: { file: '/home/you/shapes/include/shapes/measure.hpp', line: 11, character: 11 },
          message: "in instantiation of function template specialization 'shapes::size_of<Point>' requested here",
        },
        {
          location: { file: '/home/you/shapes/src/main.cpp', line: 8, character: 19 },
          message: "in instantiation of function template specialization 'shapes::measure<Point>' requested here",
        },
      ],
    });
  });

  test('a warning carries its flag as the code', () => {
    const [warning] = compilerMessages('warning');
    assert.ok(warning !== undefined);
    assert.equal(compilerProblem(warning, 'fracht build', '/').code, '-Wunused-parameter');
  });

  test('notes without a place are appended to the message; without a column, the whole line', () => {
    const message: CompilerMessage = {
      reason: 'compiler-message',
      package: 'app',
      severity: 'error',
      message: "'nullptr' was not declared in this scope",
      place: { file: 'src/app.cpp', line: 12 },
      notes: [
        { message: 'suggested alternative: NULL' },
        { message: 'declared here', place: { file: 'a.h', line: 3 } },
      ],
      rendered: '',
    };
    assert.deepEqual(compilerProblem(message, 'fracht build', '/home/you/app'), {
      location: { file: '/home/you/app/src/app.cpp', line: 11 },
      severity: 'error',
      message: "'nullptr' was not declared in this scope\nsuggested alternative: NULL",
      source: 'fracht build',
      related: [{ location: { file: '/home/you/app/a.h', line: 2 }, message: 'declared here' }],
    });
  });

  test('a note of its own, such as GCC’s #pragma message, is information', () => {
    const [note] = compilerMessages('overload-error-gcc');
    assert.ok(note !== undefined);
    assert.equal(compilerProblem(note, 'fracht build', '/').severity, 'information');
  });
});

describe('frachtProblem', () => {
  test('at its place, from fracht', () => {
    const message: FrachtMessage = {
      reason: 'fracht-message',
      severity: 'warning',
      message: 'something about the file',
      place: { file: '/home/you/a/x.toml', line: 2, column: 3 },
    };
    assert.deepEqual(frachtProblem(message, '/'), {
      location: { file: '/home/you/a/x.toml', line: 1, character: 2 },
      severity: 'warning',
      message: 'something about the file',
      source: 'fracht',
      related: [],
    });
  });

  test('none without a place', () => {
    assert.equal(frachtProblem({ reason: 'fracht-message', severity: 'error', message: 'no tests' }, '/'), undefined);
  });
});

describe('RunReport', () => {
  test('a run is complete when fracht reports the end of the build', () => {
    assert.equal(run('link-error').complete, true);
    assert.equal(run('link-error').success, false);
    assert.equal(run('warning', BUILD, 3).complete, false);
  });

  test('a link failure is no problem: it has no place', () => {
    assert.deepEqual(run('link-error').problems, []);
  });

  test("fracht's message about a file the language server checks is left to the language server", () => {
    assert.equal(run('manifest-error').problems.length, 1);
    assert.equal(
      run('manifest-error', { ...BUILD, checkedLive: (file) => file.endsWith('Fracht.toml') }).problems.length,
      0,
    );
  });
});

describe('ProblemSets', () => {
  test("a header's warning comes once, though every source that includes it reports it", () => {
    const sets = new ProblemSets();
    sets.finish('/home/you/warn', run('warning'));
    assert.deepEqual(summary(sets, 'build'), [
      "/home/you/warn/include/warn/warn.hpp:7:32 unused parameter 'unused'",
      "/home/you/warn/src/main.cpp:5:8 unused variable 'x'",
    ]);
  });

  test('a second build with nothing to do keeps the warnings; a fixed one goes', () => {
    const sets = new ProblemSets();
    sets.finish('/home/you/warn', run('warning'));
    const first = summary(sets, 'build');
    sets.finish('/home/you/warn', run('warning-again'));
    assert.deepEqual(summary(sets, 'build'), first);
    sets.finish('/home/you/warn', run('warning-fixed'));
    assert.deepEqual(summary(sets, 'build'), ["/home/you/warn/include/warn/warn.hpp:7:32 unused parameter 'unused'"]);
  });

  test('builds and lints keep their own sets', () => {
    const sets = new ProblemSets();
    sets.finish('/home/you/warn', run('tidy', LINT));
    sets.finish('/home/you/warn', run('warning'));
    const lint = summary(sets, 'lint');
    assert.equal(lint.length, 4);
    sets.finish('/home/you/warn', run('warning-fixed'));
    assert.deepEqual(summary(sets, 'lint'), lint);
    sets.finish('/home/you/warn', run('link-error', LINT));
    assert.equal(summary(sets, 'build').length, 1);
    assert.deepEqual(summary(sets, 'lint'), []);
  });

  test('a run that ended early adds what it reported and removes nothing', () => {
    const sets = new ProblemSets();
    sets.finish('/home/you/warn', run('warning'));
    const before = summary(sets, 'build');
    sets.finish('/home/you/warn', run('test-no-run', BUILD, 1));
    assert.deepEqual(
      summary(sets, 'build'),
      [...before, "/home/you/warn/tests/smoke.cpp:1:8 unused variable 'unused'"].sort(),
    );
    sets.finish('/home/you/warn', run('warning-fixed', BUILD, 0));
    assert.equal(summary(sets, 'build').length, 3);
  });

  test('packages apart; clear and keepOnly', () => {
    const sets = new ProblemSets();
    sets.finish('/home/you/warn', run('warning'));
    sets.finish('/home/you/shapes', run('template-error', { ...BUILD, directory: '/home/you/shapes' }));
    assert.equal(summary(sets, 'build').length, 3);
    sets.clear('/home/you/shapes', 'build');
    assert.equal(summary(sets, 'build').length, 2);
    assert.equal(sets.keepOnly(['/home/you/warn']), true);
    assert.equal(sets.keepOnly(['/home/you/warn']), false);
    assert.equal(sets.keepOnly([]), true);
    assert.deepEqual(summary(sets, 'build'), []);
  });
});
