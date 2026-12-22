import { defineConfig } from '@vscode/test-cli';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const { writeFakeFracht, writeLauncherFor } = require('./out/test/fake-fracht/launcher.js');
const { writeStandIn } = require('./out/test/stand-in-debugger/write.js');

// Files of the tests go under FRACHT_TEST_SCRATCH if set. The VS Code profiles of the runs are
// fresh ones in the directory profiles below .vscode-test, or below FRACHT_TEST_PROFILES, apart
// from the developer's own: VS Code puts a socket into the user data directory, and its path must
// stay below 104 characters. Only that directory profiles is emptied on every run.
const scratch = realpathSync(mkdtempSync(join(process.env.FRACHT_TEST_SCRATCH ?? tmpdir(), 'fracht-vscode-test-')));
const profiles = join(process.env.FRACHT_TEST_PROFILES || join(import.meta.dirname, '.vscode-test'), 'profiles');
rmSync(profiles, { recursive: true, force: true });
const version = process.env.FRACHT_VSCODE_VERSION ?? 'stable';

// The fracht in PATH for the tests: a real one if FRACHT_TEST_FRACHT names it, else the fake.
const pathDirectory = join(scratch, 'path');
if (process.env.FRACHT_TEST_FRACHT) {
  writeLauncherFor(pathDirectory, process.env.FRACHT_TEST_FRACHT);
} else {
  writeFakeFracht(pathDirectory, { version: '0.4.0' });
}

function profile(name, extensionsDirectory) {
  const userData = join(profiles, name);
  mkdirSync(userData, { recursive: true });
  const args = [
    `--user-data-dir=${userData}`,
    // Keeps VS Code on macOS from replacing PATH with the one of the login shell.
    '--force-disable-user-env',
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
  ];
  if (extensionsDirectory !== undefined) {
    mkdirSync(extensionsDirectory, { recursive: true });
    args.push(`--extensions-dir=${extensionsDirectory}`);
  }
  return args;
}

// Each run works on its own copy of the fixture, since commands write into it.
function workspace(name) {
  const copy = join(scratch, `${name}-workspace`);
  cpSync(join(import.meta.dirname, 'test', 'fixtures', 'workspace'), copy, { recursive: true });
  return copy;
}

// Workspaces that hold only a manifest, for the tests of when the extension counts a folder as a
// fracht project: one at depth three, one one level below the folder.
function manifestOnlyWorkspace(name, directory) {
  const folder = join(scratch, `${name}-workspace`);
  mkdirSync(join(folder, directory, 'src'), { recursive: true });
  writeFileSync(join(folder, directory, 'Fracht.toml'), '[package]\nname = "hello"\nversion = "0.1.0"\n');
  writeFileSync(join(folder, directory, 'src', 'main.cpp'), 'int main() { return 0; }\n');
  return folder;
}

// A workspace as of fracht 0.6.0: a top without [package], one member below it and one two
// levels down, and an excluded package that is a package of its own.
function virtualWorkspace(name) {
  const top = join(scratch, `${name}-workspace`);
  const files = {
    'Fracht.toml':
      '[workspace]\nmembers = ["app", "libs/*"]\nexclude = ["libs/old"]\n\n[workspace.package]\nversion = "0.2.0"\n',
    'app/Fracht.toml': '[package]\nname = "app"\nversion = { workspace = true }\n',
    'app/src/main.cpp': 'int main() { return 0; }\n',
    'app/tests/app_test.cpp': 'int main() { return 0; }\n',
    'libs/core/Fracht.toml': '[package]\nname = "core"\nversion = { workspace = true }\n',
    'libs/core/src/lib.cpp': 'int core() { return 1; }\n',
    'libs/core/src/bin/tool.cpp': 'int main() { return 0; }\n',
    'libs/core/tests/core_test.cpp': 'int main() { return 0; }\n',
    'libs/old/Fracht.toml': '[package]\nname = "old"\n',
    'libs/old/src/main.cpp': 'int main() { return 0; }\n',
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(top, file)), { recursive: true });
    writeFileSync(join(top, file), text);
  }
  return top;
}

// Stand-ins for the three debugger extensions, under their ids; see test/stand-in-debugger.
const standIns = [
  ['vadimcn.vscode-lldb', 'lldb'],
  ['ms-vscode.cpptools', 'cppdbg'],
  ['llvm-vs-code-extensions.lldb-dap', 'lldb-dap'],
].map(([id, type]) => writeStandIn(join(scratch, 'stand-ins'), id, type));

function environment(name) {
  return {
    PATH: `${pathDirectory}${delimiter}${process.env.PATH ?? ''}`,
    FRACHT_HOME: join(scratch, 'fracht-home'),
    FRACHT_TEST_SCRATCH_DIR: join(scratch, name),
    FRACHT_TEST_WORKSPACE: join(scratch, `${name}-workspace`),
    FRACHT_TEST_REAL: process.env.FRACHT_TEST_FRACHT ? '1' : '',
    FAKE_FRACHT_CALLS: join(scratch, `${name}-calls.jsonl`),
    FAKE_GTEST_CALLS: join(scratch, `${name}-test-program-calls.jsonl`),
    FRACHT_TEST_DEBUG_SESSIONS: join(scratch, `${name}-debug-sessions.jsonl`),
  };
}

const common = {
  version,
  mocha: { ui: 'tdd', timeout: 60_000, color: true },
};

const configurations = [
  {
    ...common,
    label: 'clean',
    files: 'out/test/integration/**/*.test.js',
    extensionDevelopmentPath: [import.meta.dirname, ...standIns],
    workspaceFolder: workspace('clean'),
    env: { ...environment('clean'), FRACHT_TEST_DEBUGGERS: 'stand-ins' },
    launchArgs: profile('clean', join(profiles, 'clean-extensions')),
  },
];

for (const [name, directory] of [
  ['deep-manifest', join('a', 'b', 'c')],
  ['one-level-manifest', 'app'],
]) {
  configurations.push({
    ...common,
    label: name,
    files: `out/test/quiet/${name}.test.js`,
    workspaceFolder: manifestOnlyWorkspace(name, directory),
    env: environment(name),
    launchArgs: profile(name, join(profiles, `${name}-extensions`)),
  });
}

// fracht 0.6.0 and its workspaces.
const workspacesPath = join(scratch, 'path-0.6.0');
writeFakeFracht(workspacesPath, { version: '0.6.0' });
configurations.push({
  ...common,
  label: 'workspaces',
  files: 'out/test/workspaces/**/*.test.js',
  workspaceFolder: virtualWorkspace('workspaces'),
  env: { ...environment('workspaces'), PATH: `${workspacesPath}${delimiter}${process.env.PATH ?? ''}` },
  launchArgs: profile('workspaces', join(profiles, 'workspaces-extensions')),
});

// The same workspace with fracht 0.5.0, which does not know workspaces.
const oldWorkspacesPath = join(scratch, 'path-0.5.0');
writeFakeFracht(oldWorkspacesPath, { version: '0.5.0' });
configurations.push({
  ...common,
  label: 'workspaces-old-fracht',
  files: 'out/test/workspaces-old-fracht/**/*.test.js',
  workspaceFolder: virtualWorkspace('workspaces-old-fracht'),
  env: { ...environment('workspaces-old-fracht'), PATH: `${oldWorkspacesPath}${delimiter}${process.env.PATH ?? ''}` },
  launchArgs: profile('workspaces-old-fracht', join(profiles, 'workspaces-old-fracht-extensions')),
});

// Even Better TOML is installed by many users; this run checks that the two get along.
// The newest release of it may need a newer VS Code than the oldest one this extension supports.
if (version === 'stable') {
  configurations.push({
    ...common,
    label: 'even-better-toml',
    files: ['out/test/integration/**/*.test.js'],
    installExtensions: ['tamasfe.even-better-toml'],
    workspaceFolder: workspace('even-better-toml'),
    launchArgs: profile('even-better-toml', undefined),
    env: { ...environment('even-better-toml'), FRACHT_TEST_EVEN_BETTER_TOML: '1', FRACHT_TEST_DEBUGGERS: 'none' },
  });
}

// With a real fracht, also a run in a package that it creates itself.
if (process.env.FRACHT_TEST_FRACHT) {
  const packages = join(scratch, 'real');
  mkdirSync(packages, { recursive: true });
  execFileSync(process.env.FRACHT_TEST_FRACHT, ['new', 'hello', '--vcs', 'none'], { cwd: packages, stdio: 'inherit' });
  configurations.push({
    ...common,
    label: 'real-fracht',
    files: 'out/test/real/**/*.test.js',
    workspaceFolder: join(packages, 'hello'),
    env: environment('real'),
    launchArgs: profile('real', join(profiles, 'real-extensions')),
  });
}

// With a real fracht, also a run of the Testing view in two packages that it creates: one with
// the newest googletest that fracht embeds (C++17) and one with the oldest (C++98), each with the
// tests of the googletest samples. With FRACHT_TEST_REAL_DEBUGGERS, it debugs a test with the first
// debugger named there.
if (process.env.FRACHT_TEST_FRACHT) {
  const packages = join(scratch, 'real-tests');
  mkdirSync(packages, { recursive: true });
  for (const [name, standard] of [
    ['new17', '17'],
    ['old98', '98'],
  ]) {
    execFileSync(process.env.FRACHT_TEST_FRACHT, ['new', name, '--vcs', 'none'], { cwd: packages, stdio: 'inherit' });
    const manifest = join(packages, name, 'Fracht.toml');
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(/^cxx-std = .*$/m, `cxx-std = "${standard}"`));
    rmSync(join(packages, name, 'tests', `${name}_test.cpp`));
    cpSync(
      join(import.meta.dirname, 'test', 'fixtures', 'googletest', 'sample_test.cpp'),
      join(packages, name, 'tests', 'sample_test.cpp'),
    );
  }
  const [debuggerName] = (process.env.FRACHT_TEST_REAL_DEBUGGERS ?? '').split(',').filter((name) => name !== '');
  configurations.push({
    ...common,
    label: 'real-tests',
    files: 'out/test/real-tests/**/*.test.js',
    workspaceFolder: packages,
    env: { ...environment('real-tests'), FRACHT_TEST_DEBUGGER: debuggerName ?? '' },
    launchArgs: profile(
      'real-tests',
      debuggerName === undefined
        ? join(profiles, 'real-tests-extensions')
        : join(import.meta.dirname, '.vscode-test', 'debugger-extensions', debuggerName),
    ),
  });
}

// With a real fracht and FRACHT_TEST_REAL_DEBUGGERS (such as `codelldb,cpptools`), a run per
// debugger, with the extensions in .vscode-test/debugger-extensions/<debugger>/.
if (process.env.FRACHT_TEST_FRACHT && process.env.FRACHT_TEST_REAL_DEBUGGERS) {
  for (const name of process.env.FRACHT_TEST_REAL_DEBUGGERS.split(',')) {
    const packages = join(scratch, `debug-${name}`);
    mkdirSync(packages, { recursive: true });
    execFileSync(process.env.FRACHT_TEST_FRACHT, ['new', 'hello', '--vcs', 'none'], {
      cwd: packages,
      stdio: 'inherit',
    });
    configurations.push({
      ...common,
      label: `real-${name}`,
      files: 'out/test/real-debugger/**/*.test.js',
      workspaceFolder: join(packages, 'hello'),
      env: { ...environment(`real-${name}`), FRACHT_TEST_DEBUGGER: name },
      launchArgs: profile(`real-${name}`, join(import.meta.dirname, '.vscode-test', 'debugger-extensions', name)),
    });
  }
}

// With FRACHT_TEST_WORKSPACES_FRACHT, the path of a real fracht 0.6.0 or newer, a run in a workspace
// (test/fixtures/real-workspace), and with FRACHT_TEST_REAL_DEBUGGERS also a run per debugger. Not
// part of CI or of `npm run test:integration` without the variable.
if (process.env.FRACHT_TEST_WORKSPACES_FRACHT) {
  const realWorkspacesPath = join(scratch, 'path-real-workspaces');
  writeLauncherFor(realWorkspacesPath, process.env.FRACHT_TEST_WORKSPACES_FRACHT);
  const realWorkspace = (name) => {
    const copy = join(scratch, `${name}-workspace`);
    cpSync(join(import.meta.dirname, 'test', 'fixtures', 'real-workspace'), copy, { recursive: true });
    return copy;
  };
  const realCommon = {
    ...common,
    mocha: { ...common.mocha, timeout: 180_000 },
  };
  configurations.push({
    ...realCommon,
    label: 'real-workspaces',
    files: 'out/test/real-workspaces/workspaces.test.js',
    workspaceFolder: realWorkspace('real-workspaces'),
    env: { ...environment('real-workspaces'), PATH: `${realWorkspacesPath}${delimiter}${process.env.PATH ?? ''}` },
    launchArgs: profile('real-workspaces', join(profiles, 'real-workspaces-extensions')),
  });
  for (const name of (process.env.FRACHT_TEST_REAL_DEBUGGERS ?? '').split(',').filter((named) => named !== '')) {
    configurations.push({
      ...realCommon,
      label: `real-workspaces-${name}`,
      files: 'out/test/real-workspaces/debugging.test.js',
      workspaceFolder: realWorkspace(`real-workspaces-${name}`),
      env: {
        ...environment(`real-workspaces-${name}`),
        PATH: `${realWorkspacesPath}${delimiter}${process.env.PATH ?? ''}`,
        FRACHT_TEST_DEBUGGER: name,
      },
      launchArgs: profile(
        `real-workspaces-${name}`,
        join(import.meta.dirname, '.vscode-test', 'debugger-extensions', name),
      ),
    });
  }
}

export default defineConfig(configurations);
