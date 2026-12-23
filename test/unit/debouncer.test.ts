import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Debouncer } from '../../src/core/debouncer';
import type { Timers } from '../../src/core/refreshScheduler';

class FakeClock implements Timers<number> {
  private next = 0;
  private now = 0;
  private readonly timers = new Map<number, { at: number; callback: () => void }>();

  set(callback: () => void, milliseconds: number): number {
    this.next++;
    this.timers.set(this.next, { at: this.now + milliseconds, callback });
    return this.next;
  }

  clear(handle: number): void {
    this.timers.delete(handle);
  }

  get pending(): number {
    return this.timers.size;
  }

  advance(milliseconds: number): void {
    this.now += milliseconds;
    for (const [handle, timer] of [...this.timers]) {
      if (timer.at <= this.now) {
        this.timers.delete(handle);
        timer.callback();
      }
    }
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test('a burst of triggers runs once, after things were quiet for the delay', () => {
  const clock = new FakeClock();
  let runs = 0;
  const debouncer = new Debouncer(
    250,
    () => {
      runs++;
      return Promise.resolve();
    },
    clock,
  );
  void debouncer.trigger();
  clock.advance(200);
  void debouncer.trigger();
  clock.advance(200);
  void debouncer.trigger();
  clock.advance(249);
  assert.equal(runs, 0);
  clock.advance(1);
  assert.equal(runs, 1);
  clock.advance(10_000);
  assert.equal(runs, 1);
});

test('the last trigger is not lost: it starts a run of its own after a run has started', async () => {
  const clock = new FakeClock();
  let runs = 0;
  const debouncer = new Debouncer(
    250,
    () => {
      runs++;
      return Promise.resolve();
    },
    clock,
  );
  void debouncer.trigger();
  clock.advance(250);
  assert.equal(runs, 1);
  void debouncer.trigger();
  clock.advance(250);
  assert.equal(runs, 2);
  await settle();
});

test('the promise of a burst settles after its run, and pending tells that one waits', async () => {
  const clock = new FakeClock();
  let finish = (): void => undefined;
  let finished = false;
  const debouncer = new Debouncer(
    250,
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    clock,
  );
  assert.equal(debouncer.pending, undefined);
  const first = debouncer.trigger();
  const second = debouncer.trigger();
  assert.equal(first, second);
  assert.equal(debouncer.pending, first);
  void first.then(() => {
    finished = true;
  });
  clock.advance(250);
  assert.equal(debouncer.pending, undefined);
  await settle();
  assert.equal(finished, false);
  finish();
  await settle();
  assert.equal(finished, true);
});

test('a run that fails still settles the promise', async () => {
  const clock = new FakeClock();
  const debouncer = new Debouncer(250, () => Promise.reject(new Error('no')), clock);
  const promise = debouncer.trigger();
  clock.advance(250);
  await promise;
});

test('dispose cancels the pending timer, settles the promise and ignores later triggers', async () => {
  const clock = new FakeClock();
  let runs = 0;
  const debouncer = new Debouncer(
    250,
    () => {
      runs++;
      return Promise.resolve();
    },
    clock,
  );
  const promise = debouncer.trigger();
  assert.equal(clock.pending, 1);
  debouncer.dispose();
  assert.equal(clock.pending, 0);
  await promise;
  await debouncer.trigger();
  assert.equal(clock.pending, 0);
  clock.advance(10_000);
  assert.equal(runs, 0);
});
