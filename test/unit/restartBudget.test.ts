import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RestartBudget } from '../../src/core/restartBudget';

test('gives up at the fifth crash within the window', () => {
  const budget = new RestartBudget(5, 1000);
  assert.deepEqual(
    [0, 10, 20, 30].map((time) => budget.recordCrash(time)),
    ['restart', 'restart', 'restart', 'restart'],
  );
  assert.equal(budget.recordCrash(40), 'give-up');
});

test('crashes older than the window do not count', () => {
  const budget = new RestartBudget(3, 1000);
  budget.recordCrash(0);
  budget.recordCrash(500);
  assert.equal(budget.recordCrash(1200), 'restart');
  assert.equal(budget.recordCrash(1300), 'give-up');
});

test('reset forgets the crashes', () => {
  const budget = new RestartBudget(2, 1000);
  budget.recordCrash(0);
  budget.reset();
  assert.equal(budget.recordCrash(1), 'restart');
});
