import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridIndex, haversineMeters, linearNearest, type Place, type Point } from './index.js';

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ids = (r: { neighbors: { place: Place }[] }) => r.neighbors.map((n) => n.place.id);

const distributions: Record<string, (r: () => number) => Point> = {
  city: (r) => ({ lat: 17.2 + r() * 0.5, lng: 78.2 + r() * 0.5 }),
  clustered: (r) => ({ lat: 17.4 + (r() - 0.5) ** 3, lng: 78.4 + (r() - 0.5) ** 3 }),
  world: (r) => ({ lat: r() * 180 - 90, lng: r() * 360 - 180 }),
  antimeridian: (r) => ({ lat: r() * 10 - 5, lng: r() < 0.5 ? 179 + r() : -180 + r() }),
  polar: (r) => ({ lat: 88 + r() * 2, lng: r() * 360 - 180 }),
  lattice: (r) => ({ lat: Math.floor(r() * 5), lng: Math.floor(r() * 5) }), // many exact ties
};

for (const [name, gen] of Object.entries(distributions)) {
  test(`grid equals linear scan: ${name}`, () => {
    const r = rng(11);
    for (const cell of [undefined, 0.02, 1, 40]) {
      const places = Array.from({ length: 600 }, (_, i) => ({ id: `p${i}`, ...gen(r) }));
      const grid = GridIndex.from<Place>(places, cell);
      for (let i = 0; i < 80; i++) {
        const q = i % 4 === 0 ? distributions['world']!(r) : gen(r);
        const o = {
          k: 1 + Math.floor(r() * 12),
          ...(i % 3 === 0 ? { maxMeters: r() * 2_000_000 } : {}),
          ...(i % 5 === 0 ? { filter: (p: Place) => p.id.endsWith('7') } : {}),
        };
        assert.deepEqual(ids(grid.nearest(q, o)), ids(linearNearest(places, q, o)), `${name} cell=${cell} ${JSON.stringify({ q, o })}`);
      }
    }
  });
}

test('does not stop at the first k candidates', () => {
  // The query sits at a cell edge: its own cell holds a farther point than the neighbouring cell.
  const grid = new GridIndex<Place>(1);
  grid.upsert({ id: 'same-cell-far', lat: 0.9, lng: 0.9 });
  grid.upsert({ id: 'next-cell-near', lat: 0.01, lng: -0.01 });
  assert.deepEqual(ids(grid.nearest({ lat: 0.01, lng: 0.01 }, { k: 1 })), ['next-cell-near']);
});

test('updates move and remove places', () => {
  const grid = new GridIndex<Place>(0.01);
  grid.upsert({ id: 'a', lat: 10, lng: 10 });
  grid.upsert({ id: 'b', lat: 20, lng: 20 });
  grid.upsert({ id: 'a', lat: 20.001, lng: 20 });
  assert.equal(grid.size, 2);
  assert.deepEqual(ids(grid.nearest({ lat: 20, lng: 20 }, { k: 5 })), ['b', 'a']);
  assert.equal(grid.remove('b'), true);
  assert.equal(grid.remove('b'), false);
  assert.deepEqual(ids(grid.nearest({ lat: 20, lng: 20 }, { k: 5 })), ['a']);
});

test('known distance, empty index and validation', () => {
  const d = haversineMeters({ lat: 17.385, lng: 78.4867 }, { lat: 28.6139, lng: 77.209 });
  assert.ok(Math.abs(d - 1_255_000) < 5_000, String(d));
  assert.deepEqual(new GridIndex().nearest({ lat: 0, lng: 0 }, { k: 3 }).neighbors, []);
  assert.throws(() => new GridIndex().nearest({ lat: 91, lng: 0 }, { k: 1 }), RangeError);
  assert.throws(() => new GridIndex().nearest({ lat: 0, lng: Number.NaN }, { k: 1 }), RangeError);
  assert.throws(() => new GridIndex().nearest({ lat: 0, lng: 0 }, { k: 0 }), RangeError);
});
