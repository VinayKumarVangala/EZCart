import { createHash } from 'node:crypto';
import { Redis } from 'ioredis';
import { assertThat, report, retained, round, summarize, time } from '../../../scripts/benchmarking/lib.mjs';
import { FixedWindow, LocalLimiter, RedisLimiter, SlidingLog, SlidingWindowCounter, TokenBucket } from '../dist/index.js';

const KEYS = 10_000,
  LIMIT = 100,
  PERIOD = 60_000;
const keys = Array.from({ length: KEYS }, (_, i) => `10.${i >> 8}.${i & 255}.1`);
const policy = { name: 'p', limit: LIMIT, periodMs: PERIOD };
let now = 0;
const algorithms = {
  'gcra (selected)': () => {
    const l = new LocalLimiter(1e6, () => now * 1000);
    const checks = keys.map((key) => [{ key, policy }]);
    return (i) => l.consumeSync(checks[i]).allowed;
  },
  'token bucket': () => {
    const l = new TokenBucket(LIMIT, PERIOD);
    return (i) => l.allow(keys[i], now);
  },
  'fixed window': () => {
    const l = new FixedWindow(LIMIT, PERIOD);
    return (i) => l.allow(keys[i], now);
  },
  'sliding counter': () => {
    const l = new SlidingWindowCounter(LIMIT, PERIOD);
    return (i) => l.allow(keys[i], now);
  },
  'sliding log': () => {
    const l = new SlidingLog(LIMIT, PERIOD);
    return (i) => l.allow(keys[i], now);
  },
};
const local = Object.entries(algorithms).map(([name, make]) => {
  // Worst burst: the most requests admitted in any 100 ms when a client saves its allowance for a window edge.
  now = 0;
  const b = make();
  let admitted = 0;
  for (now = PERIOD - 50; now < PERIOD + 50; now++) for (let j = 0; j < 5; j++) if (b(0)) admitted++;
  now = 0;
  const f = make();
  const t = time(
    () => {
      now += 300;
      for (let i = 0; i < KEYS; i++) f(i);
    },
    { warmup: 10, samples: 40, ops: KEYS },
  );
  const { bytes } = retained(() => {
    now = 0;
    const g = make();
    for (let r = 0; r < 100; r++) {
      now += 10;
      for (let i = 0; i < KEYS; i++) g(i);
    }
    return g;
  });
  return {
    algorithm: name,
    'ns per decision': round(t.median * 1e6, 0),
    'bytes per busy key': round(bytes / KEYS, 0),
    'admitted around a boundary (limit 100)': admitted,
  };
});
const sections = [{ title: 'in process, 10,000 keys', rows: local }];
if (process.env.REDIS_URL) {
  const redis = new Redis(`${process.env.REDIS_URL}/5`);
  const limiter = RedisLimiter.create(redis, (s) => createHash('sha1').update(s).digest('hex'), 'bench:');
  const wide = { name: `b${Date.now()}`, limit: 1e6, periodMs: PERIOD };
  const rows = [];
  for (const [concurrency, checks] of [
    [1, 1],
    [1, 2],
    [50, 1],
    [50, 2],
  ]) {
    const t = [];
    const total = concurrency === 1 ? 3000 : 30_000;
    let next = 0;
    const loop = async (record) => {
      while (next < total) {
        const i = next++;
        const s = performance.now();
        const d = await limiter.consume(Array.from({ length: checks }, (_, j) => ({ key: `${keys[i % KEYS]}:${j}`, policy: wide })));
        assertThat(d.allowed, 'refused below the limit');
        if (record) t.push(performance.now() - s);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => loop(false)));
    next = 0;
    const s = performance.now();
    await Promise.all(Array.from({ length: concurrency }, () => loop(true)));
    const seconds = (performance.now() - s) / 1000;
    const q = summarize(t);
    rows.push({
      concurrency,
      'policies per request': checks,
      'decisions/s': Math.round(total / seconds),
      'ms p50': round(q.median),
      'ms p95': round(q.p95),
      'ms p99': round(q.p99),
    });
  }
  await redis.flushdb();
  redis.disconnect();
  sections.push({ title: 'shared through Redis (container limited to 0.5 CPU, via Docker Desktop networking)', rows });
}
report('api-rate-manager', sections);
