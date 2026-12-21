import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  affectsCompileCommands,
  isCodeFile,
  packageDirectories,
  packageOf,
  workspacePackages,
} from '../../src/core/packages';

const ROOT = '/work';

describe('packageDirectories', () => {
  test('leaves out copies in build/, vendor/ and upstream/ and hidden directories', () => {
    const manifests = [
      '/work/Fracht.toml',
      '/work/libs/zip/Fracht.toml',
      '/work/build/dev/deps/fmt-10.2.1-ab12/Fracht.toml',
      '/work/vendor/fmt-10.2.1/Fracht.toml',
      '/work/libs/zip/vendor/z-1.0.0/Fracht.toml',
      '/work/upstream/Fracht.toml',
      '/work/.cache/x/Fracht.toml',
    ];
    assert.deepEqual(packageDirectories(manifests, [ROOT]), ['/work', '/work/libs/zip']);
  });

  test('a folder named build without a package above it holds packages', () => {
    assert.deepEqual(packageDirectories(['/work/build/tool/Fracht.toml'], [ROOT]), ['/work/build/tool']);
  });

  test('several workspace folders', () => {
    assert.deepEqual(packageDirectories(['/a/Fracht.toml', '/b/x/Fracht.toml'], ['/a', '/b']), ['/a', '/b/x']);
  });
});

describe('workspacePackages', () => {
  test('a manifest at the top makes the folder a project, and deep packages count', () => {
    const manifests = ['/work/Fracht.toml', '/work/libs/zip/Fracht.toml', '/work/a/b/c/d/Fracht.toml'];
    assert.deepEqual(workspacePackages(manifests, [ROOT]), ['/work', '/work/a/b/c/d', '/work/libs/zip']);
  });

  test('a manifest one level below makes the folder a project, and deeper ones count', () => {
    const manifests = ['/work/app/Fracht.toml', '/work/app/libs/zip/Fracht.toml', '/work/x/y/z/Fracht.toml'];
    assert.deepEqual(workspacePackages(manifests, [ROOT]), ['/work/app', '/work/app/libs/zip', '/work/x/y/z']);
  });

  test('manifests two or more levels below only are not a project', () => {
    assert.deepEqual(workspacePackages(['/work/crates/fracht/Fracht.toml'], [ROOT]), []);
    assert.deepEqual(workspacePackages(['/work/a/b/c/Fracht.toml', '/work/d/e/Fracht.toml'], [ROOT]), []);
  });

  test('no manifest is no project', () => {
    assert.deepEqual(workspacePackages([], [ROOT]), []);
  });

  test('a manifest in a hidden directory does not make a project', () => {
    assert.deepEqual(workspacePackages(['/work/.cache/Fracht.toml'], [ROOT]), []);
    assert.deepEqual(workspacePackages(['/work/.cache/Fracht.toml', '/work/deep/er/Fracht.toml'], [ROOT]), []);
    assert.deepEqual(workspacePackages(['/work/.cache/Fracht.toml', '/work/Fracht.toml'], [ROOT]), ['/work']);
  });

  test('of several workspace folders, deep packages are found only in the project', () => {
    const manifests = [
      '/a/Fracht.toml',
      '/a/deep/er/Fracht.toml',
      '/b/templates/base/Fracht.toml',
      '/c/x/Fracht.toml',
      '/c/x/y/z/Fracht.toml',
    ];
    assert.deepEqual(workspacePackages(manifests, ['/a', '/b', '/c']), ['/a', '/a/deep/er', '/c/x', '/c/x/y/z']);
  });

  test('copies in build/, vendor/ and upstream/ of a package are not packages and make no project', () => {
    const copies = [
      '/work/build/dev/deps/fmt-10.2.1-ab12/Fracht.toml',
      '/work/vendor/fmt-10.2.1/Fracht.toml',
      '/work/upstream/Fracht.toml',
    ];
    assert.deepEqual(workspacePackages(['/work/Fracht.toml', ...copies], [ROOT]), ['/work']);
    assert.deepEqual(workspacePackages(['/work/app/Fracht.toml', '/work/app/vendor/z/Fracht.toml'], [ROOT]), [
      '/work/app',
    ]);
    assert.deepEqual(workspacePackages(copies.slice(0, 2), [ROOT]), []);
  });

  test('a folder is a project by a manifest inside it only', () => {
    assert.deepEqual(workspacePackages(['/other/Fracht.toml'], [ROOT]), []);
    assert.deepEqual(workspacePackages(['/work2/Fracht.toml'], [ROOT]), []);
  });
});

test('packageOf takes the innermost package', () => {
  const packages = ['/work', '/work/libs/zip'];
  assert.equal(packageOf('/work/libs/zip/src/zip.cpp', packages), '/work/libs/zip');
  assert.equal(packageOf('/work/src/main.cpp', packages), '/work');
  assert.equal(packageOf('/elsewhere/a.cpp', packages), undefined);
  assert.equal(packageOf('/work', packages), undefined);
});

test('isCodeFile compares extensions exactly, as fracht does', () => {
  for (const file of [
    'a.c',
    'a.cc',
    'a.cpp',
    'a.cxx',
    'a.c++',
    'a.C',
    'a.CPP',
    'a.h',
    'a.hh',
    'a.hpp',
    'a.hxx',
    'a.h++',
    'a.inl',
    'a.ipp',
    'a.tpp',
  ]) {
    assert.equal(isCodeFile(`/work/src/${file}`), true, file);
  }
  for (const file of ['a.Cpp', 'a.H', 'a.txt', 'Makefile', '.cpp', 'a.toml']) {
    assert.equal(isCodeFile(`/work/src/${file}`), false, file);
  }
});

describe('affectsCompileCommands', () => {
  const packages = ['/work', '/work/libs/zip'];
  const cases: [string, string | undefined][] = [
    ['/work/src/extra.cpp', '/work'],
    ['/work/include/hello/hello.hpp', '/work'],
    ['/work/tools/pack/main.cpp', '/work'],
    ['/work/Fracht.toml', '/work'],
    ['/work/libs/zip/src/zip.c', '/work/libs/zip'],
    ['/work/libs/zip/Fracht.toml', '/work/libs/zip'],
    ['/work/build/dev/obj/x.cpp', undefined],
    ['/work/vendor/fmt-10.2.1/src/format.cc', undefined],
    ['/work/.git/x.cpp', undefined],
    ['/work/src/.hidden/x.cpp', undefined],
    ['/work/src/notes.txt', undefined],
    ['/work/src/Fracht.toml', undefined],
    ['/elsewhere/a.cpp', undefined],
  ];
  for (const [file, expected] of cases) {
    test(`${file} → ${String(expected)}`, () => {
      assert.equal(affectsCompileCommands(file, packages), expected);
    });
  }
});
