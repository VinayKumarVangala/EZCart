// Closed-loop load on read endpoints, after warm-up. Usage: node tests/performance/api-load.mjs [base] [seconds] [concurrency]
// Calls the API directly, as its trusted proxy would, giving each request one of many simulated client
// addresses. Without that, a single address is refused by the rate limits, which stay switched on.
import { report, round, summarize } from '../../scripts/benchmarking/lib.mjs';

const [base = 'http://127.0.0.1:4000/v1', seconds = '8', concurrency = '16'] = process.argv.slice(2);
const words = ['samsung', 'laptop', 'milk', 'shoes', 'guitar', 'camera', 'shampoo', 'drill', 'helmet', 'watch', 'sofa', 'nike'];
const areas = [
  [17.4483, 78.3915],
  [17.4156, 78.4347],
  [17.4948, 78.3996],
  [17.3616, 78.4747],
  [17.4399, 78.4983],
];
const at = (i) => {
  const [lat, lng] = areas[i % areas.length];
  return `lat=${lat}&lng=${lng}`;
};
const cases = {
  'search, repeated queries': (i) => `/search?q=${words[i % words.length]}&${at(i)}`,
  'search, distinct queries': (i) => `/search?q=${words[i % words.length]}%20${i.toString(36)}&${at(i)}`,
  suggest: (i) => `/suggest?q=${words[i % words.length].slice(0, 2 + (i % 4))}`,
  home: (i) => `/home?${at(i)}`,
};
const rows = [];
for (const [name, path] of Object.entries(cases)) {
  let i = 0;
  const run = async (ms) => {
    const t = [],
      errors = {};
    const end = performance.now() + ms;
    const started = performance.now();
    await Promise.all(
      Array.from({ length: Number(concurrency) }, async () => {
        while (performance.now() < end) {
          const s = performance.now();
          const r = await fetch(base + path(i), { headers: { 'x-forwarded-for': `10.${(i >> 12) & 255}.${(i >> 4) & 255}.${i++ & 15}` } });
          await r.arrayBuffer();
          if (r.ok) t.push(performance.now() - s);
          else errors[r.status] = (errors[r.status] ?? 0) + 1;
        }
      }),
    );
    return { t, errors, elapsed: (performance.now() - started) / 1000 };
  };
  await run(2000);
  const { t, errors, elapsed } = await run(Number(seconds) * 1000);
  const q = summarize(t);
  rows.push({
    case: name,
    'requests/s': Math.round(t.length / elapsed),
    'ms p50': round(q.median, 1),
    'ms p95': round(q.p95, 1),
    'ms p99': round(q.p99, 1),
    errors: JSON.stringify(errors),
  });
}
report('api-load', [{ title: `${concurrency} concurrent clients, ${seconds}s per case`, rows }]);
