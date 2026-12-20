import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dependencyNames, readSymbols } from '../../src/core/dependencySymbols';
import { symbols } from '../fake-fracht/main';

const MANIFEST = `[package]
name = "app"

[dependencies]
fmt = "10"
zip = { path = "libs/zip" }

[dev-dependencies]
googletest = "1.18"

[target.'cfg(unix)'.dependencies]
posix-io = "1"
`;

test('dependency names from a tree of document symbols', () => {
  assert.deepEqual(dependencyNames(readSymbols(symbols(MANIFEST))), ['fmt', 'googletest', 'posix-io', 'zip']);
});

test('table names with brackets and nested tables', () => {
  const tree = readSymbols([
    { name: '[dependencies]', children: [{ name: 'fmt', children: [] }] },
    {
      name: 'target',
      children: [
        { name: "'cfg(unix)'", children: [{ name: 'dependencies', children: [{ name: 'a', children: [] }] }] },
      ],
    },
  ]);
  assert.deepEqual(dependencyNames(tree), ['a', 'fmt']);
});

test('a flat list with container names', () => {
  const tree = readSymbols([
    { name: 'package', containerName: '' },
    { name: 'fmt', containerName: 'dependencies' },
    { name: 'googletest', containerName: 'dev-dependencies' },
    { name: 'name', containerName: 'package' },
  ]);
  assert.deepEqual(dependencyNames(tree), ['fmt', 'googletest']);
});

test('nothing usable', () => {
  assert.deepEqual(readSymbols(undefined), []);
  assert.deepEqual(readSymbols([1, null, { kind: 3 }]), []);
});
