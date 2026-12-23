import type { Timers } from './refreshScheduler';

// Runs `run` once, `delayMilliseconds` after the last `trigger` of a burst. Every trigger of a burst
// gets the promise of that one run, which settles after the run; `dispose` drops a pending run and
// settles its promise.
export class Debouncer<Handle> {
  private timer: Handle | undefined;
  private waiting: { readonly promise: Promise<void>; readonly done: () => void } | undefined;
  private disposed = false;

  constructor(
    private readonly delayMilliseconds: number,
    private readonly run: () => Promise<void>,
    private readonly timers: Timers<Handle>,
  ) {}

  // The run that is waiting for things to settle, if any.
  get pending(): Promise<void> | undefined {
    return this.waiting?.promise;
  }

  trigger(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (this.timer !== undefined) {
      this.timers.clear(this.timer);
    }
    if (this.waiting === undefined) {
      let done = (): void => undefined;
      const promise = new Promise<void>((resolve) => {
        done = resolve;
      });
      this.waiting = { promise, done };
    }
    const waiting = this.waiting;
    this.timer = this.timers.set(() => {
      this.timer = undefined;
      this.waiting = undefined;
      this.run().then(waiting.done, waiting.done);
    }, this.delayMilliseconds);
    return waiting.promise;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== undefined) {
      this.timers.clear(this.timer);
      this.timer = undefined;
    }
    this.waiting?.done();
    this.waiting = undefined;
  }
}
