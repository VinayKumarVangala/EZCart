# AdPack

Chooses which campaigns to feature so that total value is as high as possible within a budget.

It only selects. Promotion Service owns campaigns, eligibility, charging and persistence.

## Use

```ts
allocate(campaigns, { budget, slots }, maxStates?) // { selected, totalCost, totalValue, optimal, upperBound, … }
```

Costs, values and budgets are safe integers in one unit (paise). Each campaign may have a `group`; at most one per group is chosen. Invalid input throws `RangeError`.

## How it works

This is a 0/1 knapsack with two extra limits: a number of slots, and one campaign per store.

1. Drop campaigns that cannot fit, and those beaten on both cost and value by another in the same store.
2. Find a good starting answer: the better of greedy by value per rupee, and a Lagrangian relaxation. The relaxation charges a price per rupee spent, takes the best campaigns at that price, and adjusts the price until the budget just fits. It also gives an upper bound.
3. Take stores one at a time and keep partial selections. Discard a partial selection if another with no more slots costs no more and is worth at least as much (Pareto dominance, after Nemhauser and Ullmann).
4. Also discard one whose best possible completion, from the fractional relaxation, cannot beat the best answer so far.
5. Follow parent links back from the best state to list the chosen campaigns.

If more than `maxStates` partial selections are alive (default 500,000), it returns the best answer found so far with `optimal: false` and an `upperBound`, so the caller knows how far off it could be.

## Alternatives

| Approach | Why not |
|---|---|
| Greedy | Fast, but often misses the best selection; kept as the baseline |
| Table indexed by budget | Size grows with the budget in paise; at ₹1 units it already needs millions of cells |
| Integer programming solver | Handles richer rules, at the cost of a native dependency not needed for these limits |

## Complexity

Time and memory follow the number of undominated partial selections. In theory that is exponential in the worst case and limited here by `maxStates`; greedy is O(n log n).

## Correctness

1,500 random constrained instances match exhaustive search, and larger ones match an independent table. Another 1,500 run with the cap forced: the answer must be feasible, no worse than greedy, and its bound and `optimal` flag must be true. The benchmark stops if any result disagrees.

## Results

<!-- results:ad-pack -->
**Speed**

| campaigns | slots | instance | exact ms | exact p95 | greedy ms | proven | states | greedy, at least % of optimum | answer, at least % of optimum |
|---|---|---|---|---|---|---|---|---|---|
| 40 | 12 | typical | 0.674 | 1.418 | 0.019 | yes | 26 | 97.02 | 100 |
| 40 | 12 | strongly correlated | 82.32 | 104.598 | 0.028 | yes | 277,602 | 82.88 | 100 |
| 200 | 12 | typical | 3.936 | 8.521 | 0.073 | yes | 837 | 98.76 | 100 |
| 200 | 12 | strongly correlated | 60.097 | 78.841 | 0.074 | no | 407,789 | 55.22 | 92.64 |
| 1,000 | 20 | typical | 123.986 | 142.768 | 0.654 | yes | 9,740 | 99.97 | 100 |
| 1,000 | 20 | strongly correlated | 105.991 | 132.887 | 0.552 | no | 469,075 | 49.02 | 79.15 |
| 2,000 | 50 | typical | 478.34 | not measured | 1.216 | yes | 90,861 | 99.96 | 100 |
| 2,000 | 50 | strongly correlated | 186.386 | 217.677 | 0.893 | no | 720,023 | 50.32 | 79.04 |

**Solution quality**

| campaigns | instances | greedy mean % | greedy worst % | greedy suboptimal in % | exact unproven |
|---|---|---|---|---|---|
| 20 | 100 | 96.7 | 73.74 | 70 | 0 |
| 40 | 100 | 98.49 | 93.73 | 76 | 0 |
| 200 | 100 | 98.85 | 96.15 | 84 | 0 |

**Against a textbook DP table (40 campaigns, 12 slots, ₹15,000)**

| money unit | table cells | dp table ms | pareto ms | same value |
|---|---|---|---|---|
| ₹100 | 78,520 | 0.499 | 0.362 | yes |
| ₹10 | 780,520 | 4.534 | 0.361 | yes |
| ₹1 | 7,800,520 | 41.865 | 0.386 | yes |

Measured 2026-12-25 on AMD Ryzen 7 7445HS w/ Radeon 740M Graphics, 12 logical CPUs, 15.3 GB, Windows_NT 10.0.26300, Node.js v24.16.0, with the project's containers running.
<!-- /results -->

"Proven: no" means the state cap was hit. The percentages are then against the upper bound, so the true gap may be smaller. Before the Lagrangian start was added, the fallback was plain greedy and could only be guaranteed to reach 31% to 42% in those cases.

## Limits

- Strongly correlated inputs, where value is nearly cost plus a constant, are the hard case and can hit the cap.
- It runs on the calling thread. Selections run only when an administrator asks; a large hard case blocks that API process for up to a few hundred milliseconds.
- It is a pure function with no shared state, so concurrent calls are safe.
- Values are the merchants' own estimates. It does not predict clicks or pace spending.

Possible next steps: move large runs to the worker, add per-category limits.
