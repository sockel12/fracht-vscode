// Writes test/fake-fracht/googletest/: what test programs with each googletest that fracht embeds
// print, for the unit tests and the fake test programs. Run it again when fracht changes them:
//   node scripts/googletest-samples.mjs <fracht 0.4.0 or newer>
// The scratch directory becomes /home/you in the samples.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [fracht] = process.argv.slice(2);
if (fracht === undefined) {
  console.error('usage: node scripts/googletest-samples.mjs <fracht>');
  process.exit(2);
}

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'fracht-googletest-')));
const output = join(import.meta.dirname, '..', 'test', 'fake-fracht', 'googletest');
// googletest's JSON writes `/` as `\/`.
const anonymous = (text) =>
  text.replaceAll(scratch, '/home/you').replaceAll(scratch.replaceAll('/', '\\/'), '\\/home\\/you');

// The tests of the samples, also used by the tests with a real fracht.
const tests = readFileSync(
  join(import.meta.dirname, '..', 'test', 'fixtures', 'googletest', 'sample_test.cpp'),
  'utf8',
);

function write(file, text) {
  writeFileSync(file, anonymous(text));
}

function sample(cxxStd) {
  const name = `cxx${cxxStd}`;
  const directory = join(scratch, name);
  mkdirSync(join(directory, 'include'), { recursive: true });
  mkdirSync(join(directory, 'src'), { recursive: true });
  mkdirSync(join(directory, 'tests'), { recursive: true });
  writeFileSync(
    join(directory, 'Fracht.toml'),
    `[package]\nname = "${name}"\nversion = "0.1.0"\ncxx-std = "${cxxStd}"\n\n[dev-dependencies]\ngoogletest = "1"\n`,
  );
  writeFileSync(join(directory, 'src', 'lib.cpp'), 'int unused_library_symbol() { return 0; }\n');
  writeFileSync(join(directory, 'tests', 'sample_test.cpp'), tests);
  const environment = { ...process.env, FRACHT_HOME: join(scratch, 'home') };
  const built = spawnSync(fracht, ['test', '--no-run'], { cwd: directory, encoding: 'utf8', env: environment });
  if (built.status !== 0) {
    throw new Error(`fracht test --no-run failed for cxx-std ${cxxStd}:\n${built.stderr}`);
  }
  const deps = readdirSync(join(directory, 'build', 'dev', 'deps'));
  const version = /^googletest-(\d+\.\d+\.\d+)-/.exec(deps.find((entry) => entry.startsWith('googletest-')) ?? '')?.[1];
  if (version === undefined) {
    throw new Error(`no googletest in ${join(directory, 'build', 'dev', 'deps')}`);
  }
  const folder = join(output, version);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const program = join(directory, 'build', 'dev', 'bin', `${name}-tests`);
  const run = (file, args, extra = {}) => {
    const result = spawnSync(program, args, { cwd: directory, encoding: 'utf8', env: { ...environment, ...extra } });
    write(join(folder, `${file}.stdout`), result.stdout);
    write(join(folder, `${file}.stderr`), result.stderr);
    const json = join(folder, `${file}.json`);
    const written = join(scratch, `${name}-${file}.json`);
    if (existsSync(written)) {
      write(json, readFileSync(written, 'utf8'));
    }
    return { file, exitCode: result.status, signal: result.signal };
  };
  const results = [
    run('list', ['--gtest_list_tests']),
    run('list-json', ['--gtest_list_tests', `--gtest_output=json:${join(scratch, `${name}-list-json.json`)}`]),
    run('run', ['--gtest_color=yes', `--gtest_output=json:${join(scratch, `${name}-run.json`)}`]),
    run('filtered', [
      '--gtest_color=yes',
      '--gtest_filter=Small/Parity.IsEven/1:Sizes/*.AtLeastOne:Arithmetic.*-Arithmetic.Multiplies',
      `--gtest_output=json:${join(scratch, `${name}-filtered.json`)}`,
    ]),
    run('crash', ['--gtest_color=yes', `--gtest_output=json:${join(scratch, `${name}-crash.json`)}`], {
      SAMPLE_CRASH: '1',
    }),
  ];
  writeFileSync(join(folder, 'results.json'), `${JSON.stringify({ cxxStd, version, results }, null, 2)}\n`);
  console.log(`cxx-std ${cxxStd}: googletest ${version}: ${JSON.stringify(results)}`);
}

for (const cxxStd of ['98', '11', '14', '17']) {
  sample(cxxStd);
}

rmSync(scratch, { recursive: true, force: true });
