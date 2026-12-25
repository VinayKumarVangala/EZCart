import { mulberry32 } from '../../cache-policy-analyzer/dist/index.js';
import { assertThat, report, retained, round, summarize, time } from '../../../scripts/benchmarking/lib.mjs';
import { GridIndex, linearNearest } from '../dist/index.js';

const r = mulberry32(1);
const gauss = () => (r() + r() + r() + r() - 2) / 2;
const dist = {
  'uniform city': () => ({ lat: 17.2 + r() * 0.5, lng: 78.2 + r() * 0.5 }),
  clustered: () => {
    const c = Math.floor(r() * 12);
    return { lat: 17.3 + (c % 4) * 0.1 + gauss() * 0.01, lng: 78.3 + Math.floor(c / 4) * 0.12 + gauss() * 0.01 };
  },
};
const each = (qs, fn, repeat = 1) => {
  for (const q of qs) fn(q); // warm-up pass
  const t = [];
  for (let i = 0; i < repeat; i++)
    for (const q of qs) {
      const s = performance.now();
      fn(q);
      t.push(performance.now() - s);
    }
  return summarize(t);
};
const rows = [];
for (const [name, gen] of Object.entries(dist))
  for (const n of [25, 1_000, 10_000, 100_000]) {
    const places = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, ...gen() }));
    const { bytes, value: grid } = retained(() => GridIndex.from(places));
    const qs = Array.from({ length: 200 }, dist['uniform city']);
    const o = { k: 10 };
    let checks = 0;
    for (const q of qs) {
      const a = grid.nearest(q, o);
      checks += a.stats.candidates;
      assertThat(
        a.neighbors.map((x) => x.place.id).join() ===
          linearNearest(places, q, o)
            .neighbors.map((x) => x.place.id)
            .join(),
        'neighbours differ',
      );
    }
    const g = each(qs, (q) => grid.nearest(q, o), 5);
    const l = each(n > 10_000 ? qs.slice(0, 100) : qs, (q) => linearNearest(places, q, o));
    rows.push({
      distribution: name,
      places: n,
      'grid µs p50': round(g.median * 1e3, 1),
      'grid µs p99': round(g.p99 * 1e3, 1),
      'scan µs p50': round(l.median * 1e3, 1),
      speedup: `${round(l.median / g.median, 1)}x`,
      'distance checks': round(checks / qs.length, 0),
      'index MB': round(bytes / 2 ** 20, 2),
    });
  }
const places = Array.from({ length: 20_000 }, (_, i) => ({ id: `p${i}`, ...dist['uniform city']() }));
const qs = Array.from({ length: 200 }, dist['uniform city']);
const cells = [0.0005, 0.002, 0.005, 0.01, 0.05, undefined].map((c) => {
  const g = GridIndex.from(places, c);
  return { 'cell size °': c ?? `automatic (${round(g.cellDegrees, 4)})`, 'µs p50': round(each(qs, (q) => g.nearest(q, { k: 10 }), 5).median * 1e3, 1) };
});
const grid = GridIndex.from(places);
const moves = places.slice(0, 5000).map((p) => ({ ...p, lat: p.lat + 0.01 }));
const updates = [
  {
    'move a place ns': round(
      time(
        () => {
          for (const p of moves) grid.upsert(p);
          for (let i = 0; i < 5000; i++) grid.upsert(places[i]);
        },
        { ops: 10_000 },
      ).median * 1e6,
      0,
    ),
    'rebuild 20,000 ms': round(time(() => GridIndex.from(places), { warmup: 2, samples: 10 }).median, 1),
  },
];
report('nearest-place-finder', [
  { title: 'k = 10, results verified identical', rows },
  { title: 'cell size sensitivity (20,000 uniform)', rows: cells },
  { title: 'updates', rows: updates },
]);
