import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pointsTo, settingValueFor } from '../../src/core/compileCommandsSetting';

const FOLDER = '/work';
const FILE = '/work/app/build/compile_commands.json';

test('pointsTo understands the forms of the setting', () => {
  for (const value of [
    '${workspaceFolder}/app/build/compile_commands.json',
    '${workspaceFolder}/app/build',
    'app/build/compile_commands.json',
    '/work/app/build/compile_commands.json',
    ['/other/compile_commands.json', '${workspaceFolder}/app/build/compile_commands.json'],
  ]) {
    assert.equal(pointsTo(value, FILE, FOLDER), true, JSON.stringify(value));
  }
  for (const value of [undefined, '', '${workspaceFolder}/build/compile_commands.json', 42, []]) {
    assert.equal(pointsTo(value, FILE, FOLDER), false, JSON.stringify(value));
  }
});

test('settingValueFor is relative to the folder when it can be', () => {
  assert.equal(settingValueFor(FILE, FOLDER), '${workspaceFolder}/app/build/compile_commands.json');
  assert.equal(settingValueFor('/other/build/compile_commands.json', FOLDER), '/other/build/compile_commands.json');
});
