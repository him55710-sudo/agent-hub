/** Read-only device probes must never hold an HTTP response or pile up. */
export class BackgroundProbe<T> {
  private value?: T;
  private checkedAt?: number;
  private pending?: Promise<void>;
  private nextCheckAt = 0;
  private failures = 0;
  private failed = false;

  private readonly intervalMs: number;
  private readonly maxDelayMs: number;
  constructor(intervalMs = 30_000, maxDelayMs = 300_000) {
    this.intervalMs = intervalMs;
    this.maxDelayMs = maxDelayMs;
  }

  snapshot(load: () => Promise<T>, healthy: (value: T) => boolean, now = Date.now) {
    if (!this.pending && now() >= this.nextCheckAt) {
      this.pending = Promise.resolve().then(load).then(value => {
        this.value = value;
        this.failed = !healthy(value);
      }, () => { this.failed = true; }).finally(() => {
        this.checkedAt = now();
        this.failures = this.failed ? Math.min(this.failures + 1, 10) : 0;
        this.nextCheckAt = this.checkedAt + retryDelay(this.failures, this.intervalMs, this.maxDelayMs);
        this.pending = undefined;
      });
    }
    return {
      value: this.value, checkedAt: this.checkedAt, checking: !!this.pending,
      failed: this.failed, nextCheckAt: this.nextCheckAt, failures: this.failures,
    };
  }
}

export function retryDelay(failures: number, baseMs = 30_000, maxMs = 300_000) {
  return Math.min(maxMs, baseMs * 2 ** Math.min(Math.max(0, failures - 1), 10));
}
