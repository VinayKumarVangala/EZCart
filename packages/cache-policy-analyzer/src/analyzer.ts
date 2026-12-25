import { createCache, type PolicyName } from './policies.js';

export const POLICIES: readonly PolicyName[] = ['fifo', 'lru', 'lfu', 'sieve'];

export interface PolicyResult {
  policy: PolicyName | 'opt';
  hits: number;
  misses: number;
  hitRate: number;
}

export function simulate(policy: PolicyName, trace: readonly string[], capacity: number): PolicyResult {
  const cache = createCache<true>(policy, capacity);
  let hits = 0;
  for (const key of trace) {
    if (cache.get(key)) hits++;
    else cache.set(key, true);
  }
  return result(policy, hits, trace.length);
}

/**
 * Belady's clairvoyant optimum for uniform-size items: an upper bound no online policy can beat.
 * Evicts the key whose next use is farthest away, using a lazy max-heap. O(n log n).
 */
export function simulateOptimal(trace: readonly string[], capacity: number): PolicyResult {
  if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('capacity must be a positive integer');
  const next = new Float64Array(trace.length);
  const last = new Map<string, number>();
  for (let i = trace.length - 1; i >= 0; i--) {
    next[i] = last.get(trace[i]!) ?? Infinity;
    last.set(trace[i]!, i);
  }
  const cached = new Map<string, number>(); // key -> next use
  const heap: { key: string; at: number }[] = [];
  const push = (e: { key: string; at: number }) => {
    let i = heap.length;
    heap.push(e);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]!.at >= e.at) break;
      heap[i] = heap[p]!;
      i = p;
    }
    heap[i] = e;
  };
  const pop = () => {
    const top = heap[0]!;
    const e = heap.pop()!;
    if (heap.length > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1]!.at > heap[c]!.at) c++;
        if (heap[c]!.at <= e.at) break;
        heap[i] = heap[c]!;
        i = c;
      }
      heap[i] = e;
    }
    return top;
  };
  let hits = 0;
  trace.forEach((key, i) => {
    const at = next[i]!;
    if (cached.has(key)) hits++;
    else if (cached.size >= capacity) {
      let victim = pop();
      while (cached.get(victim.key) !== victim.at) victim = pop(); // skip stale heap entries
      cached.delete(victim.key);
    }
    cached.set(key, at);
    push({ key, at });
  });
  return result('opt', hits, trace.length);
}

const result = (policy: PolicyResult['policy'], hits: number, n: number): PolicyResult => ({
  policy,
  hits,
  misses: n - hits,
  hitRate: n === 0 ? 0 : hits / n,
});

export interface Analysis {
  requests: number;
  uniqueKeys: number;
  capacity: number;
  results: PolicyResult[];
  optimal: PolicyResult;
  /** Null when the trace is too short to distinguish policies from cold misses. */
  recommended: PolicyName | null;
}

/** Replays one trace against every policy. Differences below `tolerance` favour the simpler policy. */
export function analyze(trace: readonly string[], capacity: number, tolerance = 0.005): Analysis {
  const results = POLICIES.map((p) => simulate(p, trace, capacity));
  const best = Math.max(...results.map((r) => r.hitRate));
  const uniqueKeys = new Set(trace).size;
  const meaningful = trace.length >= 10 * capacity && uniqueKeys > capacity;
  return {
    requests: trace.length,
    uniqueKeys,
    capacity,
    results,
    optimal: simulateOptimal(trace, capacity),
    recommended: meaningful ? (results.find((r) => r.hitRate >= best - tolerance)!.policy as PolicyName) : null,
  };
}

/** Fixed-size ring buffer that records recent cache keys with O(1) overhead per access. */
export class TraceRecorder {
  private readonly ring: string[] = [];
  private next = 0;
  constructor(private readonly limit: number) {}
  record(key: string) {
    if (this.ring.length < this.limit) this.ring.push(key);
    else this.ring[this.next] = key;
    this.next = (this.next + 1) % this.limit;
  }
  /** Oldest first. */
  snapshot(): string[] {
    return this.ring.length < this.limit ? this.ring.slice() : [...this.ring.slice(this.next), ...this.ring.slice(0, this.next)];
  }
}
