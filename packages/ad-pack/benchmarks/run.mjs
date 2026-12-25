import { mulberry32 } from '../../cache-policy-analyzer/dist/index.js';
import { assertThat, report, round, time } from '../../../scripts/benchmarking/lib.mjs';
import { allocate, allocateDpTable, allocateGreedy } from '../dist/index.js';

const make = (n, seed, unit = 1, correlated = false) => {
  const r = mulberry32(seed);
  return Array.from({ length: n }, (_, i) => {
    const cost = Math.max(unit, Math.round((30_000 + r() * 370_000) / unit) * unit);
    return { id: `c${i}`, cost, value: Math.round(correlated ? cost + 50_000 : cost * (1.2 + r() * 3)), group: `m${Math.floor(r() * n * 0.6)}` };
  });
};
const speed = [];
for (const [n, slots] of [
  [40, 12],
  [200, 12],
  [1000, 20],
  [2000, 50],
]) {
  for (const correlated of [false, true]) {
    const cs = make(n, n, 1, correlated);
    const c = { budget: Math.floor(slots * 120_000), slots };
    const t0 = performance.now();
    const exact = allocate(cs, c, 200_000);
    const slow = performance.now() - t0 > 300; // fewer repeats where one run already takes long
    const greedy = allocateGreedy(cs, c);
    const e = time(() => allocate(cs, c, 200_000), slow ? { warmup: 1, samples: 5 } : { warmup: 3, samples: 15 });
    const g = time(() => allocateGreedy(cs, c), { warmup: 5, samples: 30 });
    speed.push({
      campaigns: n,
      slots,
      instance: correlated ? 'strongly correlated' : 'typical',
      'exact ms': round(e.median),
      'exact p95': slow ? null : round(e.p95),
      'greedy ms': round(g.median),
      proven: exact.optimal,
      states: exact.statesExplored,
      'greedy, at least % of optimum': round((100 * greedy.totalValue) / exact.upperBound, 2),
      'answer, at least % of optimum': round((100 * exact.totalValue) / exact.upperBound, 2),
    });
  }
}
const quality = [];
for (const n of [20, 40, 200]) {
  let worst = 100,
    sum = 0,
    beaten = 0,
    unproven = 0;
  const runs = 100;
  for (let s = 0; s < runs; s++) {
    const cs = make(n, 1000 + s);
    const c = { budget: 1_000_000, slots: 8 };
    const e = allocate(cs, c, 200_000);
    if (!e.optimal) unproven++;
    const pct = (100 * allocateGreedy(cs, c).totalValue) / e.totalValue;
    assertThat(pct <= 100 + 1e-9, 'greedy beat a proven optimum');
    worst = Math.min(worst, pct);
    sum += pct;
    if (pct < 100 - 1e-9) beaten++;
  }
  quality.push({
    campaigns: n,
    instances: runs,
    'greedy mean %': round(sum / runs, 2),
    'greedy worst %': round(worst, 2),
    'greedy suboptimal in %': round((100 * beaten) / runs, 1),
    'exact unproven': unproven,
  });
}
const table = [];
for (const unit of [10_000, 1_000, 100]) {
  const cs = make(40, 7, unit);
  const c = { budget: 1_500_000, slots: 12 };
  const a = allocate(cs, c),
    b = allocateDpTable(cs, c, unit, 4e8);
  assertThat(a.totalValue === b.totalValue, 'pareto and table disagree');
  table.push({
    'money unit': `₹${unit / 100}`,
    'table cells': b.statesExplored,
    'dp table ms': round(time(() => allocateDpTable(cs, c, unit, 4e8), { warmup: 1, samples: 5 }).median),
    'pareto ms': round(time(() => allocate(cs, c), { warmup: 5, samples: 20 }).median),
    'same value': true,
  });
}
report('ad-pack', [
  { title: 'speed', rows: speed },
  { title: 'solution quality', rows: quality },
  { title: 'against a textbook DP table (40 campaigns, 12 slots, ₹15,000)', rows: table },
]);
