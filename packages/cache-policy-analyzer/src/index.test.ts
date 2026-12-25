import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POLICIES, TraceRecorder, WORKLOADS, analyze, createCache, generateTrace, mulberry32, simulate, simulateOptimal, type PolicyName } from './index.js';

/** Obviously-correct O(n) models used to check the O(1) implementations. */
class Model {
  items: { key: string; freq: number; used: number; born: number; visited: boolean }[] = [];
  clock = 0;
  hand = 0;
  constructor(
    readonly policy: PolicyName,
    readonly capacity: number,
  ) {}
  access(key: string): boolean {
    this.clock++;
    const hit = this.items.find((x) => x.key === key);
    if (hit) {
      hit.freq++;
      hit.used = this.clock;
      hit.visited = true;
      return true;
    }
    if (this.items.length >= this.capacity) this.evict();
    this.items.push({ key, freq: 1, used: this.clock, born: this.clock, visited: false });
    return false;
  }
  evict() {
    if (this.policy === 'sieve') {
      if (this.hand >= this.items.length) this.hand = 0;
      while (this.items[this.hand]!.visited) {
        this.items[this.hand]!.visited = false;
        this.hand = (this.hand + 1) % this.items.length;
      }
      this.items.splice(this.hand, 1);
      // Hand at the end means "wrap to the oldest", decided before the next insert.
      if (this.hand >= this.items.length) this.hand = 0;
      return;
    }
    const rank = { fifo: (x: Model['items'][0]) => x.born, lru: (x: Model['items'][0]) => x.used, lfu: (x: Model['items'][0]) => x.freq * 1e9 + x.used }[
      this.policy
    ];
    const victim = this.items.reduce((a, b) => (rank(b) < rank(a) ? b : a));
    this.items.splice(this.items.indexOf(victim), 1);
  }
}

for (const policy of POLICIES) {
  test(`${policy} matches its reference model access by access`, () => {
    const r = mulberry32(5);
    for (const capacity of [1, 2, 7, 25]) {
      const cache = createCache<number>(policy, capacity);
      const model = new Model(policy, capacity);
      for (let i = 0; i < 5000; i++) {
        const key = `k${Math.floor(r() ** 2 * 60)}`;
        const hit = cache.get(key) !== undefined;
        if (!hit) cache.set(key, i);
        assert.equal(hit, model.access(key), `${policy} cap=${capacity} step=${i}`);
        assert.ok(cache.size <= capacity);
      }
    }
  });

  test(`${policy} stays consistent under random deletes and overwrites`, () => {
    const r = mulberry32(9);
    const cache = createCache<number>(policy, 10);
    const truth = new Map<string, number>();
    for (let i = 0; i < 20_000; i++) {
      const key = `k${Math.floor(r() * 30)}`;
      const op = r();
      if (op < 0.2) {
        cache.delete(key);
        truth.delete(key);
        assert.equal(cache.get(key), undefined);
      } else if (op < 0.6) {
        cache.set(key, i);
        truth.set(key, i);
        assert.equal(cache.get(key), i);
      } else {
        const v = cache.get(key);
        if (v !== undefined) assert.equal(v, truth.get(key));
      }
      assert.ok(cache.size <= 10);
    }
    cache.clear();
    assert.equal(cache.size, 0);
    cache.set('x', 1);
    assert.equal(cache.get('x'), 1);
  });
}

test('optimal equals exhaustive search and bounds every policy', () => {
  const r = mulberry32(2);
  for (let i = 0; i < 200; i++) {
    const trace = Array.from({ length: 12 }, () => `k${Math.floor(r() * 5)}`);
    const best = (at: number, set: string[]): number => {
      if (at === trace.length) return 0;
      const key = trace[at]!;
      if (set.includes(key)) return 1 + best(at + 1, set);
      if (set.length < 2) return best(at + 1, [...set, key]);
      return Math.max(...set.map((v) => best(at + 1, [...set.filter((x) => x !== v), key])));
    };
    assert.equal(simulateOptimal(trace, 2).hits, best(0, []));
  }
  for (const w of WORKLOADS) {
    const trace = generateTrace(w, 20_000, 2_000);
    const opt = simulateOptimal(trace, 100).hits;
    for (const p of POLICIES) assert.ok(simulate(p, trace, 100).hits <= opt, `${p} on ${w}`);
  }
});

test('analysis refuses to recommend from thin evidence', () => {
  assert.equal(analyze(['a', 'b', 'a'], 10).recommended, null);
  assert.notEqual(analyze(generateTrace('zipf', 20_000, 2_000), 100).recommended, null);
});

test('trace recorder keeps the latest accesses in order', () => {
  const t = new TraceRecorder(3);
  for (const k of ['a', 'b', 'c', 'd']) t.record(k);
  assert.deepEqual(t.snapshot(), ['b', 'c', 'd']);
});
