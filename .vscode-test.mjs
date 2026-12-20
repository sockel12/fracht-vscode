import { defineConfig } from '@vscode/test-cli';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const require = createRequire(import.meta.url);
const { writeFakeFracht, writeLauncherFor } = require('./out/test/fake-fracht/launcher.js');

// Files of the tests go under FRACHT_TEST_SCRATCH if set. The VS Code profiles of the runs are
// fresh ones in .vscode-test/profiles, apart from the developer's own: VS Code puts a socket into
// the user data directory, and its path must stay below 104 characters.
const scratch = mkdtempSync(join(process.env.FRACHT_TEST_SCRATCH ?? tmpdir(), 'fracht-vscode-test-'));
const profiles = join(import.meta.dirname, '.vscode-test', 'profiles');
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

const common = {
  version,
  workspaceFolder: 'test/fixtures/workspace',
  env: {
    PATH: `${pathDirectory}${delimiter}${process.env.PATH ?? ''}`,
    FRACHT_HOME: join(scratch, 'fracht-home'),
    FRACHT_TEST_SCRATCH_DIR: scratch,
    FRACHT_TEST_REAL: process.env.FRACHT_TEST_FRACHT ? '1' : '',
  },
  mocha: { ui: 'tdd', timeout: 60_000, color: true },
};

const configurations = [
  {
    ...common,
    label: 'clean',
    files: 'out/test/integration/**/*.test.js',
    launchArgs: profile('clean', join(profiles, 'clean-extensions')),
  },
];

// Even Better TOML is installed by many users; this run checks that the two get along.
// The newest release of it may need a newer VS Code than the oldest one this extension supports.
if (version === 'stable') {
  configurations.push({
    ...common,
    label: 'even-better-toml',
    files: ['out/test/integration/**/*.test.js'],
    installExtensions: ['tamasfe.even-better-toml'],
    launchArgs: profile('even-better-toml', undefined),
    env: { ...common.env, FRACHT_TEST_EVEN_BETTER_TOML: '1' },
  });
}

export default defineConfig(configurations);
