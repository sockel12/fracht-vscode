import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RefreshScheduler, type Timers } from '../../src/core/refreshScheduler';

class FakeTimers implements Timers<number> {
  private next = 0;
  readonly pending = new Map<number, () => void>();

  set(callback: () => void): number {
    this.next++;
    this.pending.set(this.next, callback);
    return this.next;
  }

  clear(handle: number): void {
    this.pending.delete(handle);
  }

  fire(): void {
    const callbacks = [...this.pending.values()];
    this.pending.clear();
    for (const callback of callbacks) {
      callback();
    }
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test('requests within the delay become one run', () => {
  const timers = new FakeTimers();
  const runs: string[] = [];
  const scheduler = new RefreshScheduler(
    500,
    (key) => {
      runs.push(key);
      return Promise.resolve();
    },
    timers,
  );
  scheduler.request('a');
  scheduler.request('a');
  scheduler.request('b');
  assert.equal(timers.pending.size, 2);
  timers.fire();
  assert.deepEqual(runs, ['a', 'b']);
});

test('never two runs at once; requests during a run make one more run after it', async () => {
  const timers = new FakeTimers();
  const runs: string[] = [];
  let current = deferred();
  const scheduler = new RefreshScheduler(
    500,
    (key) => {
      runs.push(key);
      return current.promise;
    },
    timers,
  );
  scheduler.request('a');
  timers.fire();
  scheduler.request('a');
  scheduler.request('a');
  assert.equal(timers.pending.size, 0);
  const first = current;
  current = deferred();
  first.resolve();
  await settle();
  assert.equal(timers.pending.size, 1);
  timers.fire();
  assert.deepEqual(runs, ['a', 'a']);
  current.resolve();
  await settle();
  assert.equal(timers.pending.size, 0);
});

test('a failed run does not stop later ones', async () => {
  const timers = new FakeTimers();
  let calls = 0;
  const scheduler = new RefreshScheduler(
    500,
    () => {
      calls++;
      return Promise.reject(new Error('compdb failed'));
    },
    timers,
  );
  scheduler.request('a');
  timers.fire();
  await settle();
  scheduler.request('a');
  timers.fire();
  await settle();
  assert.equal(calls, 2);
});

test('stop cancels what is waiting', () => {
  const timers = new FakeTimers();
  let calls = 0;
  const scheduler = new RefreshScheduler(
    500,
    () => {
      calls++;
      return Promise.resolve();
    },
    timers,
  );
  scheduler.request('a');
  scheduler.stop();
  scheduler.request('a');
  timers.fire();
  assert.equal(calls, 0);
});
