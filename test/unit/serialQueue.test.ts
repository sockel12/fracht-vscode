import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SerialQueue } from '../../src/core/serialQueue';

describe('SerialQueue', () => {
  test('a failed task is reported, and the next one runs', async () => {
    const errors: unknown[] = [];
    const ran: string[] = [];
    const queue = new SerialQueue((error) => errors.push(error));
    const failure = new Error('findFiles failed');
    await queue.run(() => Promise.reject(failure));
    await queue.run(() => {
      ran.push('second');
      return Promise.resolve();
    });
    assert.deepEqual(errors, [failure]);
    assert.deepEqual(ran, ['second']);
  });

  test('tasks run one after the other, in the order they were asked for', async () => {
    const order: string[] = [];
    const queue = new SerialQueue(() => undefined);
    const first = queue.run(async () => {
      order.push('first starts');
      await new Promise((resolve) => setTimeout(resolve, 10));
      order.push('first ends');
    });
    const second = queue.run(() => {
      order.push('second');
      return Promise.resolve();
    });
    await Promise.all([first, second]);
    assert.deepEqual(order, ['first starts', 'first ends', 'second']);
  });

  test('a task that throws at once, before its first await, does not stop the queue', async () => {
    const queue = new SerialQueue(() => undefined);
    let ran = false;
    await queue.run(() => {
      throw new Error('now');
    });
    await queue.run(() => {
      ran = true;
      return Promise.resolve();
    });
    assert.equal(ran, true);
  });
});
