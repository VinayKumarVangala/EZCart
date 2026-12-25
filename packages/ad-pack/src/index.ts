/**
 * AdPack: choose the set of campaigns that maximises expected value subject to
 *   sum(cost) <= budget,  |selection| <= slots,  at most one campaign per group.
 *
 * All money and value inputs are non-negative safe integers (paise), so results are exact.
 */
export interface Campaign {
  id: string;
  /** Integer cost charged against the budget. */
  cost: number;
  /** Integer expected value; the objective. */
  value: number;
  /** Campaigns sharing a group (for example one merchant) are mutually exclusive. */
  group?: string;
}

export interface Constraints {
  budget: number;
  slots: number;
}

export interface Allocation {
  algorithm: 'pareto' | 'greedy' | 'lagrangian' | 'dp-table';
  selected: string[];
  totalCost: number;
  totalValue: number;
  /** True only when the result is proven optimal. */
  optimal: boolean;
  /** No feasible selection can exceed this value. Equals totalValue when optimal. */
  upperBound: number;
  /** States kept (pareto) or cells evaluated (dp-table); a measure of work done. */
  statesExplored: number;
}

function validate(campaigns: readonly Campaign[], c: Constraints): void {
  const int = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!int(c.budget) || !int(c.slots)) throw new RangeError('budget and slots must be non-negative integers');
  const ids = new Set<string>();
  let total = 0;
  for (const x of campaigns) {
    if (!int(x.cost) || !int(x.value)) throw new RangeError(`campaign ${x.id}: cost and value must be non-negative integers`);
    if (ids.has(x.id)) throw new RangeError(`duplicate campaign id ${x.id}`);
    ids.add(x.id);
    total += x.value;
  }
  if (!Number.isSafeInteger(total)) throw new RangeError('total value exceeds the safe integer range');
}

/** Campaigns that could ever be selected, in a deterministic value-density order. */
function eligible(campaigns: readonly Campaign[], c: Constraints): Campaign[] {
  return campaigns
    .filter((x) => x.cost <= c.budget && x.value > 0)
    .sort((a, b) => b.value * a.cost - a.value * b.cost || b.value - a.value || (a.id < b.id ? -1 : 1));
}

const finish = (algorithm: Allocation['algorithm'], picked: Campaign[], upperBound: number | null, statesExplored: number): Allocation => {
  const totalValue = picked.reduce((s, x) => s + x.value, 0);
  const bound = upperBound ?? totalValue;
  return {
    algorithm,
    selected: picked.map((x) => x.id).sort(),
    totalCost: picked.reduce((s, x) => s + x.cost, 0),
    totalValue,
    optimal: upperBound === null || bound <= totalValue,
    upperBound: bound,
    statesExplored,
  };
};

/** Fractional budget bound combined with the best-`slots` values bound. Both relax the problem. */
function relaxedBound(items: readonly Campaign[], budget: number, slots: number): number {
  let left = budget;
  let value = 0;
  for (let i = 0; i < items.length; i++) {
    const x = items[i]!;
    if (x.cost <= left) {
      left -= x.cost;
      value += x.value;
    } else {
      value += Math.ceil((x.value * left) / x.cost);
      break;
    }
  }
  const best = items.map((x) => x.value).sort((a, b) => b - a);
  return Math.min(
    value,
    best.slice(0, slots).reduce((a, b) => a + b, 0),
  );
}

/** Density-greedy baseline, compared against the single best campaign. O(n log n). */
export function allocateGreedy(campaigns: readonly Campaign[], c: Constraints): Allocation {
  validate(campaigns, c);
  const items = eligible(campaigns, c);
  if (c.slots === 0 || items.length === 0) return finish('greedy', [], null, 0);
  const picked: Campaign[] = [];
  const groups = new Set<string>();
  let left = c.budget;
  for (const x of items) {
    if (picked.length === c.slots) break;
    if (x.cost > left || (x.group !== undefined && groups.has(x.group))) continue;
    picked.push(x);
    left -= x.cost;
    if (x.group !== undefined) groups.add(x.group);
  }
  const best = items.reduce((a, b) => (b.value > a.value ? b : a));
  const chosen = best.value > picked.reduce((s, x) => s + x.value, 0) ? [best] : picked;
  const bound = relaxedBound(items, c.budget, c.slots);
  return finish('greedy', chosen, bound, items.length);
}

/**
 * Near-optimal answer and upper bound by Lagrangian relaxation. Charging lambda per unit of cost
 * removes the budget: the best choice is then the top `slots` groups by value - lambda * cost. Any
 * lambda gives a valid upper bound, and bisection finds the one where the choice just fits. Density
 * greedy does poorly when slots are scarce, because it fills them with small, cheap campaigns.
 */
function lagrangian(items: readonly Campaign[], c: Constraints): { picked: Campaign[]; bound: number } {
  const groups = new Map<string, Campaign[]>();
  for (const x of items) {
    const key = x.group === undefined ? `item:${x.id}` : `group:${x.group}`;
    const list = groups.get(key);
    if (list) list.push(x);
    else groups.set(key, [x]);
  }
  const lists = [...groups.entries()];
  let lo = 0;
  let hi = items.reduce((m, x) => (x.cost > 0 ? Math.max(m, x.value / x.cost) : m), 0); // free campaigns never price out
  let bound = Infinity;
  let picked: Campaign[] = [];
  let pickedValue = -1;
  for (let step = 0; step < 32; step++) {
    const lambda = step === 0 ? 0 : (lo + hi) / 2;
    const ranked: { x: Campaign; key: string; gain: number }[] = [];
    for (const [key, list] of lists) {
      let x = list[0]!;
      for (const y of list) if (y.value - lambda * y.cost > x.value - lambda * x.cost) x = y;
      const gain = x.value - lambda * x.cost;
      if (gain > 0) ranked.push({ x, key, gain });
    }
    ranked.sort((a, b) => b.gain - a.gain);
    const ideal = ranked.slice(0, c.slots);
    bound = Math.min(
      bound,
      ideal.reduce((t, r) => t + r.gain, lambda * c.budget),
    );
    // Feasible answer: walk the same ranking and skip whatever no longer fits.
    const take: Campaign[] = [];
    let left = c.budget;
    let value = 0;
    for (const { x } of ranked) {
      if (take.length === c.slots) break;
      if (x.cost > left) continue;
      take.push(x);
      left -= x.cost;
      value += x.value;
    }
    if (value > pickedValue) {
      pickedValue = value;
      picked = take;
    }
    const cost = ideal.reduce((t, r) => t + r.x.cost, 0);
    if (cost > c.budget) lo = lambda;
    else if (step === 0)
      break; // the budget is not binding
    else hi = lambda;
  }
  // Values are integers, so the bound can be rounded down; the margin absorbs floating-point error.
  return { picked, bound: Math.floor(bound * (1 + 1e-12) + 1e-6) };
}

interface State {
  cost: number;
  value: number;
  item: Campaign | null;
  prev: State | null;
}

/**
 * Exact allocation by dominance pruning (Nemhauser-Ullmann), extended with a slot dimension and
 * exclusive groups. For every slot count it keeps only states for which no other state is both
 * cheaper and at least as valuable. Work depends on the number of non-dominated states and not on
 * the size of the budget, so paise-denominated budgets need no scaling.
 *
 * `maxStates` bounds memory. If it is exceeded, the best answer found so far is returned with
 * optimal=false and a valid upper bound, never a silently wrong "optimum".
 */
export function allocate(campaigns: readonly Campaign[], c: Constraints, maxStates = 500_000): Allocation {
  validate(campaigns, c);
  const greedy = allocateGreedy(campaigns, c);
  if (greedy.optimal) return { ...greedy, algorithm: 'pareto' };
  const relaxed = lagrangian(eligible(campaigns, c), c);
  const upper = Math.min(greedy.upperBound, relaxed.bound);
  const relaxedValue = relaxed.picked.reduce((t, x) => t + x.value, 0);
  const start =
    relaxedValue > greedy.totalValue
      ? finish('lagrangian', relaxed.picked, upper, greedy.statesExplored)
      : { ...greedy, upperBound: upper, optimal: upper <= greedy.totalValue };
  if (start.optimal) return { ...start, algorithm: 'pareto' };

  // Order whole groups by their densest member so the remaining-items bound stays tight.
  const byGroup = new Map<string, Campaign[]>();
  for (const x of eligible(campaigns, c)) {
    const key = x.group === undefined ? `item:${x.id}` : `group:${x.group}`;
    const list = byGroup.get(key);
    if (list) list.push(x);
    else byGroup.set(key, [x]);
  }
  const groups = [...byGroup.values()];

  const slots = Math.min(c.slots, groups.length);
  let layers: State[][] = Array.from({ length: slots + 1 }, () => []);
  layers[0] = [{ cost: 0, value: 0, item: null, prev: null }];
  let best: State | null = null;
  let bestValue = start.totalValue;
  let explored = 1;

  for (let g = 0; g < groups.length; g++) {
    const bound = makeBound(eligible(groups.slice(g + 1).flat(), c), slots);
    const next: State[][] = [];
    let alive = 0;
    for (let k = 0; k <= slots; k++) {
      const runs: State[][] = [layers[k]!];
      if (k > 0) {
        for (const item of groups[g]!) {
          const run: State[] = [];
          for (const s of layers[k - 1]!) {
            const cost = s.cost + item.cost;
            if (cost > c.budget) break; // states are sorted by cost
            run.push({ cost, value: s.value + item.value, item, prev: s });
          }
          runs.push(run);
        }
      }
      const merged = mergePareto(runs);
      const kept: State[] = [];
      for (const s of merged) {
        if (s.value > bestValue) {
          bestValue = s.value;
          best = s;
        }
        // Keep a state only if it could still beat the incumbent.
        if (s.value + bound(c.budget - s.cost, slots - k) > bestValue) kept.push(s);
      }
      next.push(kept);
      alive += kept.length;
    }
    explored += alive;
    if (alive > maxStates) return best ? finish('pareto', trace(best), upper, explored) : { ...start, statesExplored: explored };
    layers = next;
  }

  if (!best) return { ...start, algorithm: 'pareto', optimal: true, upperBound: start.totalValue, statesExplored: explored };
  return finish('pareto', trace(best), null, explored);
}

function trace(end: State): Campaign[] {
  const picked: Campaign[] = [];
  for (let s: State | null = end; s; s = s.prev) if (s.item) picked.push(s.item);
  return picked;
}

/** Merge cost-sorted runs, dropping dominated states. Output is strictly increasing in cost and value. */
function mergePareto(runs: State[][]): State[] {
  if (runs.length === 1) return runs[0]!;
  let acc = runs[0]!;
  for (let r = 1; r < runs.length; r++) {
    const b = runs[r]!;
    if (b.length === 0) continue;
    const out: State[] = [];
    let i = 0;
    let j = 0;
    let top = -1;
    while (i < acc.length || j < b.length) {
      const x = acc[i];
      const y = b[j];
      const takeX = y === undefined || (x !== undefined && (x.cost < y.cost || (x.cost === y.cost && x.value >= y.value)));
      const s = takeX ? x! : y;
      if (takeX) i++;
      else j++;
      if (s.value > top) {
        out.push(s);
        top = s.value;
      }
    }
    acc = out;
  }
  return acc;
}

/** Upper bound on extra value from `rest` (density-sorted): O(log n) per query via prefix sums. */
function makeBound(rest: readonly Campaign[], slots: number): (budget: number, slotsLeft: number) => number {
  const n = rest.length;
  const cost = new Float64Array(n + 1);
  const value = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    cost[i + 1] = cost[i]! + rest[i]!.cost;
    value[i + 1] = value[i]! + rest[i]!.value;
  }
  const byValue = rest.map((x) => x.value).sort((a, b) => b - a);
  const top = new Float64Array(slots + 1);
  for (let k = 1; k <= slots; k++) top[k] = top[k - 1]! + (byValue[k - 1] ?? 0);
  return (budget, slotsLeft) => {
    if (slotsLeft <= 0 || n === 0) return 0;
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cost[mid]! <= budget) lo = mid;
      else hi = mid - 1;
    }
    let v = value[lo]!;
    if (lo < n) v += Math.ceil((rest[lo]!.value * (budget - cost[lo]!)) / rest[lo]!.cost);
    return Math.min(v, top[slotsLeft]!);
  };
}

/**
 * Textbook 0/1 knapsack table over budget x slots, with exclusive groups. Pseudo-polynomial:
 * O(n * slots * budget/unit) time and O(groups * slots * budget/unit) memory for reconstruction.
 * It is exact only when every cost is a multiple of `unit`, which is enforced.
 */
export function allocateDpTable(campaigns: readonly Campaign[], c: Constraints, unit = 1, maxCells = 50_000_000): Allocation {
  validate(campaigns, c);
  const items = eligible(campaigns, c);
  for (const x of items) if (x.cost % unit !== 0) throw new RangeError(`cost of ${x.id} is not a multiple of ${unit}`);
  const groups = [...Map.groupBy(items, (x) => (x.group === undefined ? `item:${x.id}` : `group:${x.group}`)).values()];
  const W = Math.floor(c.budget / unit) + 1;
  const K = Math.min(c.slots, groups.length) + 1;
  if (W * K * (groups.length + 1) > maxCells) throw new RangeError('dp table exceeds maxCells');
  let prev = new Float64Array(W * K);
  const choice = groups.map(() => new Int32Array(W * K));
  groups.forEach((group, g) => {
    const cur = prev.slice();
    const pick = choice[g]!;
    group.forEach((x, idx) => {
      const w = x.cost / unit;
      for (let k = 1; k < K; k++)
        for (let b = w; b < W; b++) {
          const v = prev[(k - 1) * W + b - w]! + x.value;
          if (v > cur[k * W + b]!) {
            cur[k * W + b] = v;
            pick[k * W + b] = idx + 1;
          }
        }
    });
    prev = cur;
  });
  const picked: Campaign[] = [];
  let k = K - 1;
  let b = W - 1;
  for (let g = groups.length - 1; g >= 0 && k > 0; g--) {
    const idx = choice[g]![k * W + b]!;
    if (idx === 0) continue;
    const x = groups[g]![idx - 1]!;
    picked.push(x);
    k--;
    b -= x.cost / unit;
  }
  return finish('dp-table', picked, null, items.length * W * K);
}
