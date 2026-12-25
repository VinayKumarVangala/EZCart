# ADR 0005: Algorithm selection

**Context.** The brief gives starting algorithms for five components and asks for the best justified choice.

| Component | Chosen | Rejected, and why |
|---|---|---|
| ApiRateManager | GCRA, atomic in Redis on Redis's clock | Fixed window admits double bursts at a boundary. Sliding log stores every request. Token bucket decides identically with two fields instead of one. |
| CachePolicyAnalyzer | FIFO, LRU, LFU and SIEVE, bounded by Belady's optimum; SIEVE for the product cache | LFU keeps stale favourites when popularity shifts. |
| AdPack | Exact Pareto dynamic programming with bounds and a state cap | Greedy misses the optimum. A DP table grows with the budget in paise. |
| DupCheck | Scalable Bloom filter before a unique constraint | A hash set must keep every key. A fixed Bloom filter degrades past its planned size. |
| NearestPlaceFinder | Latitude/longitude grid with an exact stopping rule | Linear scan is linear in places. A k-d tree handles moving partners poorly. |

**Consequences.** Measurements and trade-offs are in each component README. The benchmark results are the evidence; revisit a choice when they or the workload change.
