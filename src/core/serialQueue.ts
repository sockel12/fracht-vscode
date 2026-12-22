// Runs tasks one after the other. A task that fails is reported to `onError` and ends only
// itself: the next one runs, and the promise of `run` never rejects.
export class SerialQueue {
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly onError: (error: unknown) => void) {}

  run(task: () => Promise<void>): Promise<void> {
    this.tail = this.tail.then(async () => {
      try {
        await task();
      } catch (error) {
        this.onError(error);
      }
    });
    return this.tail;
  }
}
