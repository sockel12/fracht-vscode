import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseMetadata, type Metadata, type MetadataResult } from '../../src/core/metadata';

// The example of the shared contract for `fracht metadata`.
const EXAMPLE = {
  format: 1,
  fracht: '0.4.0',
  package: {
    name: 'hello',
    version: '0.1.0',
    directory: '/home/you/hello',
    manifest: '/home/you/hello/Fracht.toml',
    'cxx-std': '17',
    'c-std': 'gnu11',
  },
  build: {
    profile: 'dev',
    target: 'x86_64-linux-musl',
    directory: '/home/you/hello/build/target/x86_64-linux-musl/dev',
    'compile-commands': '/home/you/hello/build/compile_commands.json',
  },
  programs: [{ name: 'hello', path: '/home/you/hello/build/dev/bin/hello', sources: ['src/main.cpp'] }],
  tests: [
    {
      name: 'hello',
      path: '/home/you/hello/build/dev/bin/hello-tests',
      sources: ['tests/hello_test.cpp'],
      googletest: true,
    },
  ],
  dependencies: [{ name: 'googletest', version: '1.18.0', source: 'builtin', dev: true }],
};

function ok(result: MetadataResult): Metadata {
  if (!result.ok) {
    assert.fail(result.error.message);
  }
  return result.metadata;
}

function error(result: MetadataResult): string {
  if (result.ok) {
    assert.fail('expected an error');
  }
  return result.error.message;
}

function withChange(change: (copy: Record<string, unknown>) => void): string {
  const copy: Record<string, unknown> = structuredClone(EXAMPLE);
  change(copy);
  return JSON.stringify(copy);
}

describe('parseMetadata', () => {
  test('reads the example of the contract', () => {
    assert.deepEqual(ok(parseMetadata(`${JSON.stringify(EXAMPLE, null, 2)}\n`)), {
      format: 1,
      frachtVersion: '0.4.0',
      package: {
        name: 'hello',
        version: '0.1.0',
        directory: '/home/you/hello',
        manifest: '/home/you/hello/Fracht.toml',
        cxxStd: '17',
        cStd: 'gnu11',
      },
      build: {
        profile: 'dev',
        target: 'x86_64-linux-musl',
        directory: '/home/you/hello/build/target/x86_64-linux-musl/dev',
        compileCommands: '/home/you/hello/build/compile_commands.json',
      },
      programs: [{ name: 'hello', path: '/home/you/hello/build/dev/bin/hello', sources: ['src/main.cpp'] }],
      tests: [
        {
          name: 'hello',
          path: '/home/you/hello/build/dev/bin/hello-tests',
          sources: ['tests/hello_test.cpp'],
          googletest: true,
        },
      ],
      dependencies: [{ name: 'googletest', version: '1.18.0', source: 'builtin', dev: true }],
    });
  });

  test('ignores keys it does not know', () => {
    const metadata = ok(parseMetadata(withChange((copy) => (copy['new-key'] = { anything: [1, 2] }))));
    assert.equal(metadata.package.name, 'hello');
  });

  test('keys left out stay absent', () => {
    const metadata = ok(
      parseMetadata(
        JSON.stringify({
          format: 1,
          fracht: '0.4.0',
          package: { name: 'a', version: '1.0.0', directory: '/a', manifest: '/a/Fracht.toml' },
          build: { profile: 'release', directory: '/a/build/release' },
          programs: [],
          tests: [{ name: 'a', path: '/a/build/release/bin/a-tests' }],
        }),
      ),
    );
    assert.equal('cxxStd' in metadata.package, false);
    assert.equal('target' in metadata.build, false);
    assert.equal('dependencies' in metadata, false);
    assert.deepEqual(metadata.tests, [
      { name: 'a', path: '/a/build/release/bin/a-tests', sources: [], googletest: false },
    ]);
  });

  test('a newer format is refused with what to do', () => {
    assert.equal(
      error(parseMetadata(withChange((copy) => (copy.format = 2)))),
      'the output of `fracht metadata` cannot be read: `format` is 2, but this extension reads format 1; install the version of the extension that matches your fracht',
    );
  });

  test('names the place of a missing key', () => {
    assert.match(
      error(parseMetadata(withChange((copy) => (copy.programs = [{ path: '/a/b' }])))),
      /`programs\[0\]\.name` is missing$/,
    );
  });

  test('names the place of a wrong type', () => {
    assert.match(
      error(parseMetadata(withChange((copy) => (copy.tests = [{ name: 'x', path: '/x', googletest: 'yes' }])))),
      /`tests\[0\]\.googletest` is a string, not true or false$/,
    );
  });

  test('refuses a relative path', () => {
    assert.match(
      error(parseMetadata(withChange((copy) => (copy.package = { ...EXAMPLE.package, directory: 'hello' })))),
      /`package\.directory` is "hello", not an absolute path$/,
    );
  });

  test('refuses what is not JSON or not an object', () => {
    assert.match(error(parseMetadata('error: no Fracht.toml')), /cannot be read: is not JSON/);
    assert.match(error(parseMetadata('[]')), /cannot be read: is a list, not an object$/);
  });
});
