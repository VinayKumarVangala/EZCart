/** Bounded cache with a pluggable eviction policy. Single-threaded: no method awaits or yields. */
export interface CachePolicy<V = unknown> {
  readonly name: PolicyName;
  readonly capacity: number;
  readonly size: number;
  get(key: string): V | undefined;
  set(key: string, value: V): void;
  delete(key: string): boolean;
  clear(): void;
}

export type PolicyName = 'fifo' | 'lru' | 'lfu' | 'sieve';

abstract class Base<V, E> implements CachePolicy<V> {
  abstract readonly name: PolicyName;
  protected readonly map = new Map<string, E>();
  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('capacity must be a positive integer');
  }
  get size() {
    return this.map.size;
  }
  abstract get(key: string): V | undefined;
  abstract set(key: string, value: V): void;
  abstract delete(key: string): boolean;
  abstract clear(): void;
}

interface ListNode<V> {
  key: string;
  value: V;
  newer: ListNode<V> | null;
  older: ListNode<V> | null;
}

/**
 * Queue shared by FIFO and LRU. The obvious alternative, evicting map.keys().next(), is not constant
 * time in V8: the iterator walks over the slots of every deleted entry until the table is rebuilt.
 */
abstract class QueueCache<V> extends Base<V, ListNode<V>> {
  private newest: ListNode<V> | null = null;
  private oldest: ListNode<V> | null = null;

  /** Called when an entry is read or overwritten. */
  protected abstract used(n: ListNode<V>): void;

  get(key: string) {
    const n = this.map.get(key);
    if (!n) return undefined;
    this.used(n);
    return n.value;
  }
  set(key: string, value: V) {
    const hit = this.map.get(key);
    if (hit) {
      hit.value = value;
      this.used(hit);
      return;
    }
    if (this.map.size >= this.capacity) this.delete(this.oldest!.key);
    const n: ListNode<V> = { key, value, newer: null, older: null };
    this.push(n);
    this.map.set(key, n);
  }
  delete(key: string) {
    const n = this.map.get(key);
    if (!n) return false;
    this.unlink(n);
    return this.map.delete(key);
  }
  clear() {
    this.map.clear();
    this.newest = this.oldest = null;
  }
  protected moveToNewest(n: ListNode<V>) {
    if (n === this.newest) return;
    this.unlink(n);
    this.push(n);
  }
  private push(n: ListNode<V>) {
    n.newer = null;
    n.older = this.newest;
    if (this.newest) this.newest.newer = n;
    this.newest = n;
    this.oldest ??= n;
  }
  private unlink(n: ListNode<V>) {
    if (n.newer) n.newer.older = n.older;
    else this.newest = n.older;
    if (n.older) n.older.newer = n.newer;
    else this.oldest = n.newer;
  }
}

export class FifoCache<V> extends QueueCache<V> {
  readonly name = 'fifo';
  protected used() {}
}

export class LruCache<V> extends QueueCache<V> {
  readonly name = 'lru';
  protected used(n: ListNode<V>) {
    this.moveToNewest(n);
  }
}

/** O(1) LFU: one insertion-ordered set per frequency; ties evict the least recently promoted key. */
export class LfuCache<V> extends Base<V, { value: V; freq: number }> {
  readonly name = 'lfu';
  private readonly buckets = new Map<number, Set<string>>();
  private min = 0;

  get(key: string) {
    const e = this.map.get(key);
    if (!e) return undefined;
    this.touch(key, e);
    return e.value;
  }
  set(key: string, value: V) {
    const e = this.map.get(key);
    if (e) {
      e.value = value;
      this.touch(key, e);
      return;
    }
    if (this.map.size >= this.capacity) {
      const victim = this.lowest().values().next().value!;
      this.delete(victim);
    }
    this.map.set(key, { value, freq: 1 });
    this.bucket(1).add(key);
    this.min = 1;
  }
  delete(key: string) {
    const e = this.map.get(key);
    if (!e) return false;
    this.unlink(key, e.freq);
    return this.map.delete(key);
  }
  clear() {
    this.map.clear();
    this.buckets.clear();
    this.min = 0;
  }
  private touch(key: string, e: { freq: number }) {
    this.unlink(key, e.freq);
    if (this.min === e.freq && !this.buckets.has(e.freq)) this.min = e.freq + 1;
    e.freq++;
    this.bucket(e.freq).add(key);
  }
  private bucket(freq: number) {
    let b = this.buckets.get(freq);
    if (!b) this.buckets.set(freq, (b = new Set()));
    return b;
  }
  private unlink(key: string, freq: number) {
    const b = this.buckets.get(freq)!;
    b.delete(key);
    if (b.size === 0) this.buckets.delete(freq);
  }
  private lowest() {
    // `min` can be stale only after an explicit delete(); then look up the real minimum.
    let b = this.buckets.get(this.min);
    if (!b) {
      this.min = Math.min(...this.buckets.keys());
      b = this.buckets.get(this.min)!;
    }
    return b;
  }
}

interface SieveNode<V> {
  key: string;
  value: V;
  visited: boolean;
  newer: SieveNode<V> | null;
  older: SieveNode<V> | null;
}

/**
 * SIEVE (Zhang et al., NSDI 2024). A FIFO queue with one "visited" bit and a moving hand. Hits only
 * set a bit, so popular items survive while one-hit wonders are evicted quickly.
 */
export class SieveCache<V> extends Base<V, SieveNode<V>> {
  readonly name = 'sieve';
  private newest: SieveNode<V> | null = null;
  private oldest: SieveNode<V> | null = null;
  private hand: SieveNode<V> | null = null;

  get(key: string) {
    const n = this.map.get(key);
    if (!n) return undefined;
    n.visited = true;
    return n.value;
  }
  set(key: string, value: V) {
    const hit = this.map.get(key);
    if (hit) {
      hit.value = value;
      hit.visited = true;
      return;
    }
    if (this.map.size >= this.capacity) this.evict();
    const n: SieveNode<V> = { key, value, visited: false, newer: null, older: this.newest };
    if (this.newest) this.newest.newer = n;
    this.newest = n;
    this.oldest ??= n;
    this.map.set(key, n);
  }
  delete(key: string) {
    const n = this.map.get(key);
    if (!n) return false;
    if (this.hand === n) this.hand = n.newer;
    this.unlink(n);
    return true;
  }
  clear() {
    this.map.clear();
    this.newest = this.oldest = this.hand = null;
  }
  private evict() {
    let n = this.hand ?? this.oldest!;
    while (n.visited) {
      n.visited = false;
      n = n.newer ?? this.oldest!;
    }
    this.hand = n.newer;
    this.unlink(n);
  }
  private unlink(n: SieveNode<V>) {
    if (n.newer) n.newer.older = n.older;
    else this.newest = n.older;
    if (n.older) n.older.newer = n.newer;
    else this.oldest = n.newer;
    this.map.delete(n.key);
  }
}

export function createCache<V>(policy: PolicyName, capacity: number): CachePolicy<V> {
  switch (policy) {
    case 'fifo':
      return new FifoCache<V>(capacity);
    case 'lru':
      return new LruCache<V>(capacity);
    case 'lfu':
      return new LfuCache<V>(capacity);
    case 'sieve':
      return new SieveCache<V>(capacity);
  }
}
