import { assertThat, report, retained, round, time } from '../../../scripts/benchmarking/lib.mjs';
import { POLICIES, WORKLOADS, createCache, generateTrace, simulate, simulateOptimal } from '../dist/index.js';

const hit = [];
for (const w of WORKLOADS)
  for (const capacity of [100, 1000]) {
    const row = { workload: w, capacity };
    const seeds = [1, 2, 3];
    const opt = seeds.map((s) => simulateOptimal(generateTrace(w, 100_000, 10_000, s), capacity).hitRate);
    for (const p of POLICIES) {
      const rates = seeds.map((s) => simulate(p, generateTrace(w, 100_000, 10_000, s), capacity).hitRate);
      rates.forEach((x, i) => assertThat(x <= opt[i], `${p} beat the optimum`));
      row[`${p} %`] = round((100 * rates.reduce((a, b) => a + b)) / 3, 1);
    }
    row['optimum %'] = round((100 * opt.reduce((a, b) => a + b)) / 3, 1);
    hit.push(row);
  }
const trace = generateTrace('zipf', 200_000, 50_000);
const cost = POLICIES.map((p) => {
  const t = time(() => simulate(p, trace, 5000), { warmup: 3, samples: 15, ops: trace.length });
  const { bytes } = retained(() => {
    const c = createCache(p, 50_000);
    for (let i = 0; i < 50_000; i++) c.set(`key-${i}`, i);
    return c;
  });
  return { policy: p, 'ns per access': round(t.median * 1e6, 0), 'M accesses/s': round(1 / t.median / 1e3, 1), 'bytes per entry': round(bytes / 50_000, 0) };
});
report('cache-policy-analyzer', [
  { title: 'hit rate, 100,000 requests, 10,000 keys, mean of 3 seeds', rows: hit },
  { title: 'cost (zipf, 50,000 keys)', rows: cost },
]);
