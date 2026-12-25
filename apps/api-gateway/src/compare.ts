import { allocate, allocateGreedy } from '@ezcart/ad-pack';
import { FixedWindow, LocalLimiter, SlidingLog, SlidingWindowCounter } from '@ezcart/api-rate-manager';
import { analyze, generateTrace } from '@ezcart/cache-policy-analyzer';
import { HashSetFilter, ScalableBloomFilter, type DupFilter } from '@ezcart/dup-check';
import { GridIndex, linearNearest, type Place } from '@ezcart/nearest-place-finder';
import { PRODUCT_CACHE_SIZE } from '@ezcart/search-integration-service';
import type { Container } from './container.js';

export interface Comparison {
  workload: string;
  /** "live" ran over current application data; "generated" ran now over a generated input. */
  source: 'live' | 'generated';
  rows: { name: string; selected?: boolean; values: Record<string, number | string | null> }[];
  check: { description: string; passed: boolean } | null;
}

const ms = (fn: () => void) => {
  const t = performance.now();
  fn();
  return round(performance.now() - t, 3);
};
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Runs the real implementations now and reports what was measured. Nothing here is precomputed. */
export async function compare(c: Container, component: string): Promise<Comparison> {
  switch (component) {
    case 'search': {
      const r = await c.smart.compare('samsung');
      const row = (name: string, m: typeof r.smart, selected = false) => ({
        name,
        ...(selected ? { selected } : {}),
        values: {
          'retrieval ms': m.cacheHit ? null : round(m.retrievalNanos / 1e6, 4),
          'total ms': round(m.latencyNanos / 1e6, 4),
          'terms scanned': m.termsScanned,
          'nodes visited': m.trieNodesVisited,
          cache: m.cacheHit ? 'hit' : 'miss',
        },
      });
      return {
        workload: 'SearchSmart index, query "samsung"',
        source: 'live',
        rows: [row('Radix trie', r.smart, true), row('Linear scan', r.linear)],
        check: null,
      };
    }
    case 'nearest': {
      const live = await c.catalogue.activeMerchants();
      const useLive = live.length >= 1000;
      const places: Place[] = useLive
        ? live
        : Array.from({ length: 20_000 }, (_, i) => ({ id: `g${i}`, lat: 17.2 + ((i * 0.6180339887) % 1) * 0.5, lng: 78.2 + ((i * 0.7548776662) % 1) * 0.5 }));
      const grid = GridIndex.from(places);
      const queries = Array.from({ length: 100 }, (_, i) => ({ lat: 17.2 + ((i * 0.37) % 1) * 0.5, lng: 78.2 + ((i * 0.73) % 1) * 0.5 }));
      const a: string[] = [];
      const b: string[] = [];
      const gridMs = ms(() => queries.forEach((q) => a.push(...grid.nearest(q, { k: 10 }).neighbors.map((n) => n.place.id))));
      const scanMs = ms(() => queries.forEach((q) => b.push(...linearNearest(places, q, { k: 10 }).neighbors.map((n) => n.place.id))));
      return {
        workload: `${places.length} places, 100 queries, k = 10`,
        source: useLive ? 'live' : 'generated',
        rows: [
          { name: 'Exact grid rings', selected: true, values: { 'ms per query': round(gridMs / 100, 4) } },
          { name: 'Linear scan', values: { 'ms per query': round(scanMs / 100, 4) } },
        ],
        check: { description: 'Both returned identical neighbours', passed: a.join() === b.join() },
      };
    }
    case 'cache': {
      const live = c.discovery.productTrace.snapshot();
      const liveRun = analyze(live, PRODUCT_CACHE_SIZE);
      const useLive = liveRun.recommended !== null;
      const r = useLive ? liveRun : analyze(generateTrace('zipf', 20_000, 5_000), 500);
      return {
        workload: `${r.requests} lookups, ${r.uniqueKeys} keys, capacity ${r.capacity}${useLive ? '' : ' (too little live traffic to compare)'}`,
        source: useLive ? 'live' : 'generated',
        rows: [...r.results, r.optimal].map((x) => ({
          name: x.policy === 'opt' ? 'Theoretical optimum' : x.policy.toUpperCase(),
          ...(x.policy === 'sieve' ? { selected: true } : {}),
          values: { 'hit rate %': round(x.hitRate * 100) },
        })),
        check: { description: 'No policy exceeded the optimum', passed: r.results.every((x) => x.hits <= r.optimal.hits) },
      };
    }
    case 'adpack': {
      const campaigns = (await c.promotions.eligible()).map((x) => ({ id: x.id, cost: x.costPaise, value: x.expectedValuePaise, group: x.merchantId }));
      const limits = { budget: Math.floor(campaigns.reduce((s, x) => s + x.cost, 0) / 3), slots: 8 };
      let exact = allocate([], limits);
      let greedy = exact;
      const exactMs = ms(() => (exact = allocate(campaigns, limits)));
      const greedyMs = ms(() => (greedy = allocateGreedy(campaigns, limits)));
      const row = (name: string, r: typeof exact, t: number, selected = false) => ({
        name,
        ...(selected ? { selected } : {}),
        values: { 'value ₹': round(r.totalValue / 100), 'cost ₹': round(r.totalCost / 100), optimal: r.optimal ? 'proven' : 'no', ms: t },
      });
      return {
        workload: `${campaigns.length} eligible campaigns, ₹${round(limits.budget / 100)} budget, ${limits.slots} slots`,
        source: 'live',
        rows: [row('Exact (Pareto)', exact, exactMs, true), row('Greedy', greedy, greedyMs)],
        check: { description: 'Exact value is at least the greedy value', passed: exact.totalValue >= greedy.totalValue },
      };
    }
    case 'dupcheck': {
      const n = 20_000;
      const keys = Array.from({ length: 2 * n }, (_, i) => `brand ${i % 97}|product ${i}|category`);
      const run = (name: string, f: DupFilter, selected = false) => {
        const add = ms(() => {
          for (let i = 0; i < n; i++) f.add(keys[i]!);
        });
        let wrong = 0;
        const probe = ms(() => {
          for (let i = n; i < 2 * n; i++) if (f.mightContain(keys[i]!)) wrong++;
        });
        return {
          name,
          ...(selected ? { selected } : {}),
          values: {
            'insert ms': add,
            'lookup ms': probe,
            'false positives %': round((wrong / n) * 100, 3),
            'filter KB': Number.isNaN(f.memoryBytes) ? null : round(f.memoryBytes / 1024, 1),
          },
        };
      };
      const bloom = new ScalableBloomFilter(5_000, 0.001);
      const rows = [run('Scalable Bloom', bloom, true), run('Hash set', new HashSetFilter())];
      let missed = 0;
      for (let i = 0; i < n; i++) if (!bloom.mightContain(keys[i]!)) missed++;
      return { workload: `${n} inserts, ${n} absent lookups`, source: 'generated', rows, check: { description: 'No false negatives', passed: missed === 0 } };
    }
    default: {
      const policy = { name: 'demo', limit: 100, periodMs: 1000, burst: 20 };
      const burst = (allow: (now: number) => boolean) => {
        let n = 0;
        for (const at of [990, 1010]) for (let i = 0; i < 100; i++) if (allow(at)) n++;
        return n;
      };
      let now = 0;
      const gcra = new LocalLimiter(1000, () => now * 1000);
      const fixed = new FixedWindow(100, 1000);
      const log = new SlidingLog(100, 1000);
      const counter = new SlidingWindowCounter(100, 1000);
      const rows = [
        {
          name: 'GCRA (burst 20)',
          selected: true,
          values: {
            admitted: burst((t) => {
              now = t;
              return gcra.consumeSync([{ key: 'k', policy }]).allowed;
            }),
            'state per key': '1 number',
          },
        },
        { name: 'Fixed window', values: { admitted: burst((t) => fixed.allow('k', t)), 'state per key': '2 numbers' } },
        { name: 'Sliding counter', values: { admitted: burst((t) => counter.allow('k', t)), 'state per key': '3 numbers' } },
        { name: 'Sliding log', values: { admitted: burst((t) => log.allow('k', t)), 'state per key': 'up to 100 numbers' } },
      ];
      return {
        workload: '200 requests within 20 ms, across a window boundary, limit 100/s',
        source: 'generated',
        rows,
        check: { description: 'GCRA held the burst limit', passed: (rows[0]!.values.admitted as number) <= 22 },
      };
    }
  }
}
