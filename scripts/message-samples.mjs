// Writes test/fake-fracht/samples/: what a real fracht prints with --message-format json, for the
// unit tests and the fake fracht. Run it again when the format changes:
//   node scripts/message-samples.mjs <fracht 0.4.0 or newer> [<GCC's g++, such as g++-16>]
// clang-tidy comes from CLANG_TIDY or PATH. The scratch directory becomes /home/you in the samples.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const [fracht, gcc] = process.argv.slice(2);
if (fracht === undefined) {
  console.error('usage: node scripts/message-samples.mjs <fracht> [<g++>]');
  process.exit(2);
}

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'fracht-samples-')));
const output = join(import.meta.dirname, '..', 'test', 'fake-fracht', 'samples');
mkdirSync(output, { recursive: true });

function write(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function createPackage(name, files) {
  const directory = join(scratch, name);
  write(join(directory, 'Fracht.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\ncxx-std = "17"\n`);
  for (const folder of ['include', 'src', 'tests']) {
    mkdirSync(join(directory, folder), { recursive: true });
  }
  for (const [file, text] of Object.entries(files)) {
    write(join(directory, file), text);
  }
  return directory;
}

function sample(name, directory, args, environment = {}) {
  const result = spawnSync(fracht, [...args.slice(0, 1), '--message-format', 'json', ...args.slice(1)], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, FRACHT_HOME: join(scratch, 'home'), ...environment },
  });
  const anonymous = (text) => text.replaceAll(scratch, '/home/you');
  write(join(output, `${name}.jsonl`), anonymous(result.stdout));
  write(join(output, `${name}.stderr`), anonymous(result.stderr));
  console.log(`${name}: exit code ${String(result.status)}, ${String(result.stdout.split('\n').length - 1)} lines`);
}

const header =
  '#pragma once\n#include <string>\n\nnamespace warn {\n\nstd::string greeting();\n\ninline int twice(int value, int unused) {\n    return value * 2;\n}\n\n}\n';
const warn = createPackage('warn', {
  'include/warn/warn.hpp': header,
  'src/warn.cpp':
    '#include "warn/warn.hpp"\n\nnamespace warn {\n\nstd::string greeting() {\n    return "Hello";\n}\n\n}\n',
  'src/main.cpp':
    '#include "warn/warn.hpp"\n\n#include <iostream>\n\nint main() {\n    int x;\n    std::cout << warn::greeting() << warn::twice(2, 3) << \'\\n\';\n    return 0;\n}\n',
  'tests/smoke.cpp': 'int main() {\n    int unused = 3;\n    return 0;\n}\n',
  '.clang-tidy':
    "Checks: >\n  bugprone-*,\n  readability-*,\n  -readability-identifier-length,\n  -readability-magic-numbers\nHeaderFilterRegex: '(include|src|tests)/'\n",
});
sample('warning', warn, ['build']);
sample('warning-again', warn, ['build']);
sample('test-no-run', warn, ['test', '--no-run']);
sample('tidy', warn, ['tidy']);
write(
  join(warn, 'src', 'main.cpp'),
  '#include "warn/warn.hpp"\n\n#include <iostream>\n\nint main() {\n    std::cout << warn::greeting() << warn::twice(2, 3) << \'\\n\';\n    return 0;\n}\n',
);
sample('warning-fixed', warn, ['build']);

// No standard library headers: GCC from Homebrew on macOS cannot read the SDK's.
const template = {
  'include/shapes/measure.hpp':
    '#pragma once\n\nnamespace shapes {\n\ntemplate <typename T>\nint size_of(const T& value) {\n    return value.size();\n}\n\ntemplate <typename T>\nint measure(const T& value) {\n    return size_of(value);\n}\n\n}\n',
  'src/main.cpp':
    '#include "shapes/measure.hpp"\n\nstruct Point {\n    int x;\n};\n\nint main() {\n    Point point{1};\n    return shapes::measure(point);\n}\n',
};
sample('template-error', createPackage('shapes', template), ['build']);
const overload = {
  'src/main.cpp':
    '#pragma message("remember the units")\n\nint pick(int value) { return value; }\nint pick(double value) { return 0; }\n\nint main() {\n    return pick(1L);\n}\n',
};
sample('overload-error', createPackage('overload', overload), ['build']);
if (gcc !== undefined) {
  sample('template-error-gcc', createPackage('shapes-gcc', template), ['build'], { CXX: gcc });
  sample('overload-error-gcc', createPackage('overload-gcc', overload), ['build'], { CXX: gcc });
}

sample(
  'link-error',
  createPackage('link', { 'src/main.cpp': 'int helper(int value);\n\nint main() {\n    return helper(1);\n}\n' }),
  ['build'],
);

const broken = createPackage('broken', {});
write(join(broken, 'Fracht.toml'), '[package]\nname = "broken\nversion = "0.1.0"\n');
sample('manifest-error', broken, ['build']);

const untested = createPackage('untested', { 'src/main.cpp': 'int main() { return 0; }\n' });
rmSync(join(untested, 'tests'), { recursive: true });
sample('missing-tests-directory', untested, ['build']);

rmSync(scratch, { recursive: true, force: true });
