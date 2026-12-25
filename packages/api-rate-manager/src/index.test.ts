import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FixedWindow,
  LocalLimiter,
  ResilientLimiter,
  SlidingLog,
  SlidingWindowCounter,
  TokenBucket,
  validatePolicy,
  type Limiter,
  type Policy,
} from './index.js';

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('GCRA makes the same decisions as a token bucket', () => {
  const r = rng(1);
  for (const [limit, periodMs, burst] of [
    [10, 1000, 10],
    [5, 1000, 2],
    [100, 1000, 20],
    [1, 500, 1],
  ] as const) {
    let now = 1_000_000;
    const gcra = new LocalLimiter(100, () => now * 1000);
    const bucket = new TokenBucket(limit, periodMs, burst);
    const policy: Policy = { name: 'p', limit, periodMs, burst };
    for (let i = 0; i < 20_000; i++) {
      now += Math.floor(r() * ((2 * periodMs) / limit));
      assert.equal(gcra.consumeSync([{ key: 'k', policy }]).allowed, bucket.allow('k', now), `step ${i} limit=${limit}`);
    }
  }
});

test('fixed window admits a double burst at the boundary; sliding log, sliding counter and GCRA do not', () => {
  const policy = { name: 'p', limit: 10, periodMs: 1000, burst: 5 };
  let now = 0;
  const gcra = new LocalLimiter(10, () => now * 1000);
  const count = (allow: () => boolean) => {
    let n = 0;
    for (const at of [990, 1010]) {
      now = at;
      for (let i = 0; i < 10; i++) if (allow()) n++;
    }
    return n;
  };
  const fixed = new FixedWindow(10, 1000);
  const log = new SlidingLog(10, 1000);
  const counter = new SlidingWindowCounter(10, 1000);
  assert.equal(
    count(() => fixed.allow('k', now)),
    20,
  );
  assert.equal(
    count(() => log.allow('k', now)),
    10,
  );
  assert.equal(
    count(() => counter.allow('k', now)),
    10,
  );
  assert.equal(
    count(() => gcra.consumeSync([{ key: 'k', policy }]).allowed),
    5,
  );
});

test('a denial by one policy consumes nothing from the others', () => {
  let now = 0;
  const l = new LocalLimiter(100, () => now);
  const tight: Policy = { name: 'route', limit: 1, periodMs: 1000 };
  const loose: Policy = { name: 'ip', limit: 5, periodMs: 1000 };
  assert.equal(
    l.consumeSync([
      { key: 'a', policy: tight },
      { key: 'a', policy: loose },
    ]).allowed,
    true,
  );
  for (let i = 0; i < 10; i++) {
    const d = l.consumeSync([
      { key: 'a', policy: tight },
      { key: 'a', policy: loose },
    ]);
    assert.equal(d.allowed, false);
    assert.equal(d.policy, 'route');
    assert.ok(d.retryAfterMs > 0 && d.retryAfterMs <= 1000);
  }
  assert.equal(l.consumeSync([{ key: 'a', policy: loose }]).remaining, 3);
  now += 1_000_000;
  assert.equal(l.consumeSync([{ key: 'a', policy: tight }]).allowed, true);
});

test('retryAfter is sufficient', () => {
  let now = 0;
  const l = new LocalLimiter(100, () => now);
  const policy: Policy = { name: 'p', limit: 3, periodMs: 1000 };
  for (let i = 0; i < 3; i++) l.consumeSync([{ key: 'k', policy }]);
  const d = l.consumeSync([{ key: 'k', policy }]);
  assert.equal(d.allowed, false);
  now += d.retryAfterMs * 1000;
  assert.equal(l.consumeSync([{ key: 'k', policy }]).allowed, true);
});

test('local state is bounded', () => {
  const l = new LocalLimiter(1000, () => 0);
  const policy: Policy = { name: 'p', limit: 1, periodMs: 60_000 };
  for (let i = 0; i < 10_000; i++) l.consumeSync([{ key: `k${i}`, policy }]);
  assert.ok(l.size <= 1000);
});

test('falls back locally on failure and stops hammering the primary', async () => {
  let calls = 0;
  const broken: Limiter = {
    consume: async () => {
      calls++;
      throw new Error('down');
    },
  };
  let reported = 0;
  const l = new ResilientLimiter(broken, new LocalLimiter(), () => reported++, 60_000);
  const policy: Policy = { name: 'p', limit: 2, periodMs: 60_000 };
  const out = [];
  for (let i = 0; i < 4; i++) out.push((await l.consume([{ key: 'k', policy }])).allowed);
  assert.deepEqual(out, [true, true, false, false]);
  assert.equal(calls, 1);
  assert.equal(reported, 1);
  assert.equal(l.degraded, true);
});

test('invalid policies are rejected', () => {
  assert.throws(() => validatePolicy({ name: 'x', limit: 0, periodMs: 1 }), RangeError);
  assert.throws(() => validatePolicy({ name: 'x', limit: 1, periodMs: 1, burst: 0.5 }), RangeError);
});
