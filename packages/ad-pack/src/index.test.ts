import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allocate, allocateDpTable, allocateGreedy, type Campaign, type Constraints } from './index.js';

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bruteForce(cs: Campaign[], c: Constraints): number {
  let best = 0;
  for (let mask = 0; mask < 1 << cs.length; mask++) {
    const pick = cs.filter((_, i) => mask & (1 << i));
    const groups = pick.flatMap((x) => (x.group === undefined ? [] : [x.group]));
    if (pick.length > c.slots || new Set(groups).size !== groups.length) continue;
    if (pick.reduce((s, x) => s + x.cost, 0) > c.budget) continue;
    best = Math.max(
      best,
      pick.reduce((s, x) => s + x.value, 0),
    );
  }
  return best;
}

function checkFeasible(cs: Campaign[], c: Constraints, selected: string[], cost: number, value: number) {
  const pick = selected.map((id) => cs.find((x) => x.id === id)!);
  const groups = pick.flatMap((x) => (x.group === undefined ? [] : [x.group]));
  assert.ok(pick.length <= c.slots);
  assert.equal(new Set(groups).size, groups.length);
  assert.equal(
    pick.reduce((s, x) => s + x.cost, 0),
    cost,
  );
  assert.equal(
    pick.reduce((s, x) => s + x.value, 0),
    value,
  );
  assert.ok(cost <= c.budget);
}

test('matches brute force on 1500 random constrained instances', () => {
  const r = rng(7);
  for (let i = 0; i < 1500; i++) {
    const n = 1 + Math.floor(r() * 10);
    const cs = Array.from({ length: n }, (_, j): Campaign => ({
      id: `c${j}`,
      cost: Math.floor(r() * 30),
      value: Math.floor(r() * 40),
      ...(r() < 0.6 ? { group: `g${Math.floor(r() * 4)}` } : {}),
    }));
    const c = { budget: Math.floor(r() * 80), slots: Math.floor(r() * 6) };
    const expected = bruteForce(cs, c);
    for (const run of [allocate(cs, c), allocateDpTable(cs, c)]) {
      assert.equal(run.totalValue, expected, JSON.stringify({ cs, c, run }));
      assert.equal(run.optimal, true);
      checkFeasible(cs, c, run.selected, run.totalCost, run.totalValue);
    }
    const g = allocateGreedy(cs, c);
    checkFeasible(cs, c, g.selected, g.totalCost, g.totalValue);
    assert.ok(g.upperBound >= expected, 'greedy bound must be valid');
    if (g.optimal) assert.equal(g.totalValue, expected);
  }
});

test('a capped answer is feasible, no worse than greedy, and its bound and flag are valid', () => {
  const r = rng(11);
  let capped = 0;
  for (let i = 0; i < 1500; i++) {
    const n = 1 + Math.floor(r() * 10);
    const cs = Array.from({ length: n }, (_, j): Campaign => ({
      id: `c${j}`,
      cost: Math.floor(r() * 30),
      value: Math.floor(r() * 40),
      ...(r() < 0.6 ? { group: `g${Math.floor(r() * 4)}` } : {}),
    }));
    const c = { budget: Math.floor(r() * 80), slots: Math.floor(r() * 6) };
    const expected = bruteForce(cs, c);
    const out = allocate(cs, c, 1);
    checkFeasible(cs, c, out.selected, out.totalCost, out.totalValue);
    assert.ok(out.totalValue >= allocateGreedy(cs, c).totalValue);
    assert.ok(out.upperBound >= expected, JSON.stringify({ cs, c, out, expected }));
    if (out.optimal) assert.equal(out.totalValue, expected);
    else capped++;
  }
  assert.ok(capped > 50, `the cap was exercised ${capped} times`);
});

test('beats greedy where density misleads', () => {
  const cs = [
    { id: 'dense', cost: 6, value: 13 },
    { id: 'a', cost: 5, value: 10 },
    { id: 'b', cost: 5, value: 10 },
  ];
  const c = { budget: 10, slots: 3 };
  assert.equal(allocateGreedy(cs, c).totalValue, 13);
  assert.deepEqual(allocate(cs, c).selected, ['a', 'b']);
});

test('state cap returns a near-optimal answer with an honest optimality flag', () => {
  const r = rng(3);
  const cs = Array.from({ length: 60 }, (_, i) => {
    const cost = 1_000_000 + Math.floor(r() * 9_000_000);
    return { id: `c${i}`, cost, value: cost + 1_000_000 };
  });
  const out = allocate(cs, { budget: 60_000_007, slots: 12 }, 50);
  assert.equal(out.optimal, false);
  assert.ok(out.upperBound >= out.totalValue);
  assert.ok(out.totalValue >= 0.9 * out.upperBound, `${out.totalValue} of ${out.upperBound}`);
});

test('edge cases and validation', () => {
  assert.deepEqual(allocate([], { budget: 5, slots: 1 }).selected, []);
  assert.deepEqual(allocate([{ id: 'a', cost: 1, value: 1 }], { budget: 5, slots: 0 }).selected, []);
  assert.deepEqual(allocate([{ id: 'free', cost: 0, value: 1 }], { budget: 0, slots: 1 }).selected, ['free']);
  assert.throws(() => allocate([{ id: 'a', cost: 1.5, value: 1 }], { budget: 5, slots: 1 }), RangeError);
  assert.throws(() => allocate([{ id: 'a', cost: -1, value: 1 }], { budget: 5, slots: 1 }), RangeError);
  assert.throws(
    () =>
      allocate(
        [
          { id: 'a', cost: 1, value: 1 },
          { id: 'a', cost: 1, value: 1 },
        ],
        { budget: 5, slots: 1 },
      ),
    RangeError,
  );
});
