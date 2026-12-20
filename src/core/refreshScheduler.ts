export interface Timers<Handle> {
  set(callback: () => void, milliseconds: number): Handle;
  clear(handle: Handle): void;
}

interface Entry<Handle> {
  timer?: Handle | undefined;
  running: boolean;
  again: boolean;
}

// Runs `run(key)` once things settle after `request(key)`: requests within the delay are one,
// a key never runs twice at once, and requests during a run lead to one more run after it.
export class RefreshScheduler<Handle> {
  private readonly entries = new Map<string, Entry<Handle>>();
  private stopped = false;

  constructor(
    private readonly delayMilliseconds: number,
    private readonly run: (key: string) => Promise<void>,
    private readonly timers: Timers<Handle>,
  ) {}

  request(key: string): void {
    if (this.stopped) {
      return;
    }
    const entry: Entry<Handle> = this.entries.get(key) ?? { running: false, again: false };
    this.entries.set(key, entry);
    if (entry.running) {
      entry.again = true;
      return;
    }
    if (entry.timer !== undefined) {
      this.timers.clear(entry.timer);
    }
    entry.timer = this.timers.set(() => {
      entry.timer = undefined;
      void this.start(key, entry);
    }, this.delayMilliseconds);
  }

  stop(): void {
    this.stopped = true;
    for (const entry of this.entries.values()) {
      if (entry.timer !== undefined) {
        this.timers.clear(entry.timer);
      }
    }
    this.entries.clear();
  }

  private async start(key: string, entry: Entry<Handle>): Promise<void> {
    entry.running = true;
    try {
      await this.run(key);
    } catch {
      // The run reports its own failures; a failure must not end the refreshes of this key.
    } finally {
      entry.running = false;
      if (entry.again) {
        entry.again = false;
        this.request(key);
      }
    }
  }
}
