import { AppError } from './errors.js';

/** Circuit breaker: opens after consecutive failures, then lets one trial call through. */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;
  private trial = false;
  constructor(
    readonly name: string,
    private readonly threshold = 5,
    private readonly cooldownMs = 10_000,
    private readonly now = Date.now,
  ) {}
  get state(): 'closed' | 'open' | 'half-open' {
    if (this.openUntil === 0) return 'closed';
    return this.now() < this.openUntil ? 'open' : 'half-open';
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === 'open' || (state === 'half-open' && this.trial)) throw new Error(`${this.name} circuit is open`);
    this.trial = state === 'half-open';
    try {
      const out = await fn();
      this.failures = 0;
      this.openUntil = 0;
      return out;
    } catch (err) {
      if (++this.failures >= this.threshold || state === 'half-open') this.openUntil = this.now() + this.cooldownMs;
      throw err;
    } finally {
      this.trial = false;
    }
  }
}

/** Concurrent callers for the same key share one execution, so a cold cache is filled once. */
export class SingleFlight {
  private readonly inFlight = new Map<string, Promise<unknown>>();
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const running = this.inFlight.get(key);
    if (running) return running as Promise<T>;
    const p = fn().finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, p);
    return p;
  }
}

/** Runs at most `concurrency` jobs at once and queues up to `maxQueue` more; beyond that it refuses. */
export class Semaphore {
  private running = 0;
  private readonly queue: (() => void)[] = [];
  constructor(
    private readonly concurrency: number,
    private readonly maxQueue: number,
  ) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.concurrency) {
      if (this.queue.length >= this.maxQueue) throw new AppError(503, 'busy', 'The service is busy, please try again');
      await new Promise<void>((resolve) => this.queue.push(resolve)); // the finishing job hands over its slot
    } else this.running++;
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.running--;
    }
  }
}
