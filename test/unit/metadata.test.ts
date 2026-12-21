import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseMetadata, parseMetadataDocument, type Metadata, type MetadataResult } from '../../src/core/metadata';

// The example of the documentation of `fracht metadata` (fracht pull request #34).
const EXAMPLE = {
  format: 1,
  fracht: '0.4.0',
  package: {
    name: 'hello',
    version: '0.1.0',
    directory: '/home/you/hello',
    manifest: '/home/you/hello/Fracht.toml',
    'cxx-std': '17',
  },
  build: {
    profile: 'dev',
    directory: '/home/you/hello/build/dev',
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
  dependencies: [{ name: 'googletest', version: '1.18.0', source: 'builtin' }],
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
  test('reads the example of the documentation', () => {
    assert.deepEqual(ok(parseMetadata(`${JSON.stringify(EXAMPLE, null, 2)}\n`)), {
      format: 1,
      frachtVersion: '0.4.0',
      package: {
        name: 'hello',
        version: '0.1.0',
        directory: '/home/you/hello',
        manifest: '/home/you/hello/Fracht.toml',
        cxxStd: '17',
      },
      build: {
        profile: 'dev',
        directory: '/home/you/hello/build/dev',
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
      dependencies: [{ name: 'googletest', version: '1.18.0', source: 'builtin' }],
    });
  });

  test('reads a release build for a target with a C standard', () => {
    const metadata = ok(
      parseMetadata(
        withChange((copy) => {
          copy.package = { ...EXAMPLE.package, 'c-std': 'gnu11' };
          copy.build = {
            profile: 'release',
            target: 'x86_64-linux-musl',
            directory: '/home/you/hello/build/target/x86_64-linux-musl/release',
            'compile-commands': '/home/you/hello/build/compile_commands.json',
          };
        }),
      ),
    );
    assert.equal(metadata.package.cStd, 'gnu11');
    assert.equal(metadata.build.target, 'x86_64-linux-musl');
    assert.equal(metadata.build.profile, 'release');
  });

  test('ignores keys it does not know', () => {
    const metadata = ok(parseMetadata(withChange((copy) => (copy['new-key'] = { anything: [1, 2] }))));
    assert.equal(metadata.package.name, 'hello');
  });

  test('keys left out stay absent: no standards, no target, no Fracht.lock, a path dependency', () => {
    const metadata = ok(
      parseMetadata(
        JSON.stringify({
          format: 1,
          fracht: '0.4.0',
          package: { name: 'a', version: '1.0.0', directory: '/a', manifest: '/a/Fracht.toml' },
          build: { profile: 'dev', directory: '/a/build/dev', 'compile-commands': '/a/build/compile_commands.json' },
          programs: [],
          tests: [],
        }),
      ),
    );
    assert.equal('cxxStd' in metadata.package, false);
    assert.equal('cStd' in metadata.package, false);
    assert.equal('target' in metadata.build, false);
    assert.equal('dependencies' in metadata, false);
    assert.deepEqual([metadata.programs, metadata.tests], [[], []]);
    const withPathDependency = ok(
      parseMetadata(withChange((copy) => (copy.dependencies = [{ name: 'zip', version: '0.2.0' }]))),
    );
    assert.deepEqual(withPathDependency.dependencies, [{ name: 'zip', version: '0.2.0' }]);
  });

  test('reads run-environment, and leaves it absent without the key', () => {
    const variables = { QT_PLUGIN_PATH: '/qt/plugins', OUR_MODULE_PATH: '/our' };
    const metadata = ok(parseMetadata(withChange((copy) => (copy['run-environment'] = variables))));
    assert.deepEqual(metadata.runEnvironment, variables);
    assert.equal('runEnvironment' in ok(parseMetadata(JSON.stringify(EXAMPLE))), false);
  });

  test('run-environment must be an object of strings', () => {
    assert.match(
      error(parseMetadata(withChange((copy) => (copy['run-environment'] = { A: 1 })))),
      /`run-environment\.A` is the number 1, not a string$/,
    );
    assert.match(
      error(parseMetadata(withChange((copy) => (copy['run-environment'] = ['A=1'])))),
      /`run-environment` is a list, not an object$/,
    );
  });

  test('an empty list of dependencies is kept apart from none known', () => {
    assert.deepEqual(ok(parseMetadata(withChange((copy) => (copy.dependencies = [])))).dependencies, []);
  });

  for (const key of ['programs', 'tests']) {
    test(`${key} is always present`, () => {
      assert.match(
        error(parseMetadata(withChange((copy) => (copy[key] = undefined)))),
        new RegExp(`\`${key}\` is missing$`),
      );
    });
  }

  test('googletest is always present', () => {
    assert.match(
      error(parseMetadata(withChange((copy) => (copy.tests = [{ name: 'x', path: '/x', sources: [] }])))),
      /`tests\[0\]\.googletest` is missing$/,
    );
  });

  test('a newer format is refused with what to do', () => {
    assert.equal(
      error(parseMetadata(withChange((copy) => (copy.format = 2)))),
      'the output of `fracht metadata` cannot be read: `format` is 2, but this extension reads format 1; install the version of the extension that matches your fracht',
    );
  });

  test('names the place of a missing key', () => {
    assert.match(
      error(parseMetadata(withChange((copy) => (copy.programs = [{ path: '/a/b', sources: [] }])))),
      /`programs\[0\]\.name` is missing$/,
    );
  });

  test('names the place of a wrong type', () => {
    assert.match(
      error(
        parseMetadata(withChange((copy) => (copy.tests = [{ name: 'x', path: '/x', sources: [], googletest: 'yes' }]))),
      ),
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

// What fracht 0.6.0 prints in a workspace (docs/content/commands/fracht-metadata.md).
const WORKSPACE = {
  directory: '/home/you/shop',
  manifest: '/home/you/shop/Fracht.toml',
  'build-directory': '/home/you/shop/build',
  'compile-commands': '/home/you/shop/build/compile_commands.json',
  members: [
    { name: 'app', directory: '/home/you/shop/app' },
    { name: 'core', directory: '/home/you/shop/libs/core' },
  ],
};

describe('parseMetadataDocument', () => {
  test('the top of a workspace without a package has only the workspace', () => {
    const parsed = parseMetadataDocument(JSON.stringify({ format: 1, fracht: '0.6.0', workspace: WORKSPACE }));
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.document, {
      kind: 'workspace',
      frachtVersion: '0.6.0',
      workspace: {
        directory: '/home/you/shop',
        manifest: '/home/you/shop/Fracht.toml',
        buildDirectory: '/home/you/shop/build',
        compileCommands: '/home/you/shop/build/compile_commands.json',
        members: WORKSPACE.members,
      },
    });
  });

  test('a member has its package and the workspace', () => {
    const parsed = parseMetadataDocument(withChange((copy) => (copy.workspace = WORKSPACE)));
    assert.ok(parsed.ok && parsed.document.kind === 'package');
    const names = parsed.document.metadata.workspace;
    assert.deepEqual(names, {
      directory: '/home/you/shop',
      manifest: '/home/you/shop/Fracht.toml',
      buildDirectory: '/home/you/shop/build',
      compileCommands: '/home/you/shop/build/compile_commands.json',
      members: WORKSPACE.members,
    });
  });

  test('output before fracht 0.6.0 has no workspace', () => {
    const parsed = parseMetadataDocument(JSON.stringify(EXAMPLE));
    assert.ok(parsed.ok && parsed.document.kind === 'package');
    assert.equal(parsed.document.metadata.workspace, undefined);
  });

  test('a workspace that lacks its members is an error that names them', () => {
    const incomplete: Record<string, unknown> = { ...WORKSPACE };
    delete incomplete.members;
    const parsed = parseMetadataDocument(JSON.stringify({ format: 1, fracht: '0.6.0', workspace: incomplete }));
    assert.ok(!parsed.ok);
    assert.match(parsed.error.message, /`workspace\.members` is missing/);
  });

  test('a top without a package is no package', () => {
    assert.match(
      error(parseMetadata(JSON.stringify({ format: 1, fracht: '0.6.0', workspace: WORKSPACE }))),
      /top of a workspace that is no package/,
    );
  });
});
