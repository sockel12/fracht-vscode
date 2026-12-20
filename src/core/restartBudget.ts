export type CrashDecision = 'restart' | 'give-up';

export class RestartBudget {
  private crashTimes: number[] = [];

  constructor(
    readonly maxCrashes: number,
    readonly windowMilliseconds: number,
  ) {}

  recordCrash(now: number): CrashDecision {
    this.crashTimes = [...this.crashTimes.filter((time) => now - time < this.windowMilliseconds), now];
    return this.crashTimes.length >= this.maxCrashes ? 'give-up' : 'restart';
  }

  reset(): void {
    this.crashTimes = [];
  }
}
