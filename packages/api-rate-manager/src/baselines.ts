/** Alternative algorithms, kept for comparison and correctness tests. Times are in milliseconds. */
export interface SimpleLimiter {
  readonly name: string;
  allow(key: string, now: number): boolean;
}

export class FixedWindow implements SimpleLimiter {
  readonly name = 'fixed-window';
  private readonly m = new Map<string, { window: number; count: number }>();
  constructor(
    private readonly limit: number,
    private readonly periodMs: number,
  ) {}
  allow(key: string, now: number) {
    const window = Math.floor(now / this.periodMs);
    const e = this.m.get(key);
    if (!e || e.window !== window) {
      this.m.set(key, { window, count: 1 });
      return true;
    }
    if (e.count >= this.limit) return false;
    e.count++;
    return true;
  }
}

/** Weights the previous window by its overlap; approximate, two counters per key. */
export class SlidingWindowCounter implements SimpleLimiter {
  readonly name = 'sliding-window-counter';
  private readonly m = new Map<string, { window: number; count: number; prev: number }>();
  constructor(
    private readonly limit: number,
    private readonly periodMs: number,
  ) {}
  allow(key: string, now: number) {
    const window = Math.floor(now / this.periodMs);
    let e = this.m.get(key);
    if (!e || e.window < window - 1) this.m.set(key, (e = { window, count: 0, prev: 0 }));
    else if (e.window === window - 1) Object.assign(e, { window, prev: e.count, count: 0 });
    const weight = 1 - (now % this.periodMs) / this.periodMs;
    if (e.prev * weight + e.count + 1 > this.limit) return false;
    e.count++;
    return true;
  }
}

/** Exact sliding window; stores up to `limit` timestamps per key. */
export class SlidingLog implements SimpleLimiter {
  readonly name = 'sliding-log';
  private readonly m = new Map<string, number[]>();
  constructor(
    private readonly limit: number,
    private readonly periodMs: number,
  ) {}
  allow(key: string, now: number) {
    let log = this.m.get(key);
    if (!log) this.m.set(key, (log = []));
    while (log.length > 0 && log[0]! <= now - this.periodMs) log.shift();
    if (log.length >= this.limit) return false;
    log.push(now);
    return true;
  }
}

/** Token bucket with two fields per key. GCRA must make identical decisions. */
export class TokenBucket implements SimpleLimiter {
  readonly name = 'token-bucket';
  private readonly m = new Map<string, { tokens: number; at: number }>();
  constructor(
    private readonly limit: number,
    private readonly periodMs: number,
    private readonly burst = limit,
  ) {}
  allow(key: string, now: number) {
    const e = this.m.get(key) ?? { tokens: this.burst, at: now };
    e.tokens = Math.min(this.burst, e.tokens + ((now - e.at) * this.limit) / this.periodMs);
    e.at = now;
    this.m.set(key, e);
    if (e.tokens < 1 - 1e-9) return false;
    e.tokens -= 1;
    return true;
  }
}
