import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { actsOnOneMember } from '../../src/core/frachtCommands';
import { parseVersionOutput } from '../../src/core/version';
import {
  compileCommandsFile,
  declaresWorkspace,
  packageLists,
  selectionDirectory,
  topAbove,
  usesWorkspaceValue,
  workspaceNeedsNewerFracht,
  workspaceOf,
  type Workspace,
} from '../../src/core/workspaces';

const SHOP: Workspace = {
  directory: '/w/shop',
  manifest: '/w/shop/Fracht.toml',
  buildDirectory: '/w/shop/build',
  compileCommands: '/w/shop/build/compile_commands.json',
  members: [
    { name: 'app', directory: '/w/shop/app' },
    { name: 'core', directory: '/w/shop/libs/core' },
  ],
  virtual: true,
};

describe('declaresWorkspace', () => {
  test('a [workspace] table, also with subtables, and not a comment or a key', () => {
    assert.equal(declaresWorkspace('[workspace]\nmembers = ["a"]\n'), true);
    assert.equal(declaresWorkspace('[package]\nname = "a"\n\n  [workspace.package]\nversion = "1"\n'), true);
    assert.equal(declaresWorkspace('# [workspace]\n[package]\nname = "a"\n'), false);
    assert.equal(declaresWorkspace('[package]\nname = "workspace"\n'), false);
  });
});

describe('usesWorkspaceValue', () => {
  test('a key that takes its value from the top, and not a comment, a name or another value', () => {
    assert.equal(usesWorkspaceValue('[package]\nversion = { workspace = true }\n'), true);
    assert.equal(usesWorkspaceValue('[dependencies]\ncore = { workspace = true, features = ["a"] }\n'), true);
    assert.equal(usesWorkspaceValue('[package]\nversion.workspace = true\n'), true);
    assert.equal(usesWorkspaceValue('# version = { workspace = true }\n[package]\nname = "a"\n'), false);
    assert.equal(usesWorkspaceValue('[package]\nname = "a"\nworkspace = false\n'), false);
  });
});

describe('workspaceNeedsNewerFracht', () => {
  const version = (text: string) => parseVersionOutput(`fracht ${text}\n`);
  const top = '[workspace]\nmembers = ["app"]\n';
  const member = '[package]\nname = "app"\nversion = { workspace = true }\n';
  const plain = '[package]\nname = "app"\nversion = "0.1.0"\n';

  test('a version below 0.6.0 and a workspace manifest', () => {
    assert.equal(workspaceNeedsNewerFracht(version('0.5.0'), top), true);
    assert.equal(workspaceNeedsNewerFracht(version('0.5.9'), member), true);
    assert.equal(workspaceNeedsNewerFracht(version('0.4.0'), top), true);
  });

  test('exactly 0.6.0 and newer know workspaces', () => {
    assert.equal(workspaceNeedsNewerFracht(version('0.6.0'), top), false);
    assert.equal(workspaceNeedsNewerFracht(version('0.6.1'), top), false);
    assert.equal(workspaceNeedsNewerFracht(version('1.0.0'), member), false);
  });

  test('a pre-release counts by its numbers', () => {
    assert.equal(workspaceNeedsNewerFracht(version('0.6.0-rc.1'), top), false);
    assert.equal(workspaceNeedsNewerFracht(version('0.5.0-rc.1'), top), true);
  });

  test('no known version, no hint', () => {
    assert.equal(workspaceNeedsNewerFracht(version('not a version'), top), false);
    assert.equal(workspaceNeedsNewerFracht(undefined, top), false);
  });

  test('a failure that is not about workspaces gets no hint', () => {
    assert.equal(workspaceNeedsNewerFracht(version('0.5.0'), plain), false);
    assert.equal(workspaceNeedsNewerFracht(version('0.5.0'), undefined), false);
  });
});

describe('topAbove', () => {
  const manifests = new Map([
    ['/w/shop', '[workspace]\nmembers = ["libs/*"]\n'],
    ['/w/shop/libs/core', '[package]\nname = "core"\n'],
  ]);
  const read = (directory: string): string | undefined => manifests.get(directory);

  test('the nearest manifest above with [workspace], at any depth', () => {
    assert.equal(topAbove('/w/shop/libs/core', read), '/w/shop');
    assert.equal(topAbove('/w/shop/libs/core/tests/deep', read), '/w/shop');
  });

  test('none above a package of its own', () => {
    assert.equal(topAbove('/w/other', read), undefined);
    assert.equal(topAbove('/w/shop', read), undefined);
  });
});

describe('packageLists', () => {
  test('the members at any depth are packages; a top without a package is a target, not a package', () => {
    const lists = packageLists(['/w/shop', '/w/shop/app'], [SHOP], ['/w/shop']);
    assert.deepEqual(lists.packages, ['/w/shop/app', '/w/shop/libs/core']);
    assert.deepEqual(lists.targets, ['/w/shop', '/w/shop/app', '/w/shop/libs/core']);
  });

  test('a top that is a package is one, and a member', () => {
    const top: Workspace = { ...SHOP, virtual: false, members: [{ name: 'shop', directory: '/w/shop' }] };
    assert.deepEqual(packageLists(['/w/shop'], [top], ['/w/shop']).packages, ['/w/shop']);
  });

  test('a workspace above the folder adds only the members inside the folder', () => {
    const lists = packageLists(['/w/shop/libs/core'], [SHOP], ['/w/shop/libs/core']);
    assert.deepEqual(lists.packages, ['/w/shop/libs/core']);
    assert.deepEqual(lists.targets, ['/w/shop/libs/core']);
  });

  test('without a workspace, every manifest is a package, as before fracht 0.6.0', () => {
    const lists = packageLists(['/w/a', '/w/b'], [], ['/w']);
    assert.deepEqual(lists, { packages: ['/w/a', '/w/b'], targets: ['/w/a', '/w/b'] });
  });

  test('a package of its own below the top stays a package', () => {
    assert.deepEqual(packageLists(['/w/shop/libs/old'], [SHOP], ['/w/shop']).packages, [
      '/w/shop/app',
      '/w/shop/libs/core',
      '/w/shop/libs/old',
    ]);
  });
});

describe('what a workspace shares', () => {
  test('profile and target are those of the top, and the compile database is the one of fracht', () => {
    assert.equal(selectionDirectory('/w/shop/libs/core', [SHOP]), '/w/shop');
    assert.equal(selectionDirectory('/w/shop', [SHOP]), '/w/shop');
    assert.equal(selectionDirectory('/w/other', [SHOP]), '/w/other');
    assert.equal(compileCommandsFile('/w/shop/libs/core', [SHOP]), '/w/shop/build/compile_commands.json');
    assert.equal(compileCommandsFile('/w/other', [SHOP]), '/w/other/build/compile_commands.json');
  });
});

describe('workspaceOf', () => {
  test('a document without a workspace has none', () => {
    assert.equal(
      workspaceOf({
        kind: 'package',
        metadata: {
          format: 1,
          frachtVersion: '0.5.0',
          package: { name: 'a', version: '1', directory: '/a', manifest: '/a/Fracht.toml' },
          build: { profile: 'dev', directory: '/a/build/dev', compileCommands: '/a/build/compile_commands.json' },
          programs: [],
          tests: [],
        },
      }),
      undefined,
    );
  });
});

describe('actsOnOneMember', () => {
  test('add, remove and package; build and the rest act on every member', () => {
    assert.deepEqual(
      (['add', 'remove', 'package', 'build', 'test', 'fmt', 'tidy', 'compdb'] as const).map(actsOnOneMember),
      [true, true, true, false, false, false, false, false],
    );
  });
});
