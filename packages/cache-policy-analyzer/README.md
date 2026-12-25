# CachePolicyAnalyzer

Bounded in-process caches with four eviction policies, and a simulator that shows which suits a recorded workload.

**It does not control Redis.** Redis evicts by its own `volatile-lru` setting. The chosen policy runs only in the API's in-process product cache.

## Use

```ts
const cache = createCache<Product>('sieve', 1_000);
analyze(recorder.snapshot(), 1_000); // hit rate per policy, the optimum, and a recommendation
```

`TraceRecorder` keeps the most recent accesses in a ring buffer. The DEV panel replays that real trace through every policy.

## Policies

| Policy | Idea | Structure |
|---|---|---|
| FIFO | evict the oldest | map and linked list |
| LRU | evict the least recently used | map and linked list, moved on every hit |
| LFU | evict the least often used | one ordered set per frequency |
| SIEVE | FIFO with a "used" bit and a moving hand | map and linked list; a hit only sets a bit |
| Optimum | evict what is needed furthest in the future (Belady) | simulation only; bounds what any policy can do |

## Choice

The product cache uses **SIEVE**. On skewed traffic, which product views resemble, it equals or beats LFU, and it recovers when popularity shifts, where LFU does not. It is also cheap on a hit.

It is not best everywhere: LRU wins clearly when recent items are re-read soon, and no policy helps when a loop is larger than the cache. The analyzer recommends the simplest policy within half a point of the best (FIFO, then LRU, LFU, SIEVE), and refuses to recommend from too few accesses.

## Correctness

Each policy is compared, access by access, with a simple reference model on random traces, and again with random deletes and overwrites. The optimum is checked against exhaustive search and must never be beaten.

## Results

<!-- results:cache-policy-analyzer -->
**Hit rate, 100,000 requests, 10,000 keys, mean of 3 seeds**

| workload | capacity | fifo % | lru % | lfu % | sieve % | optimum % |
|---|---|---|---|---|---|---|
| zipf | 100 | 22.5 | 26.2 | 37.4 | 38.4 | 47.1 |
| zipf | 1,000 | 51 | 55.5 | 62.1 | 62.1 | 73.7 |
| recency | 100 | 18.7 | 19.1 | 4.1 | 13.9 | 49.8 |
| recency | 1,000 | 82.3 | 85.1 | 12.3 | 73.5 | 90 |
| scan | 100 | 18 | 20.8 | 29.9 | 30.6 | 37.7 |
| scan | 1,000 | 38.4 | 40.5 | 49.4 | 49.4 | 58.8 |
| shift | 100 | 22.5 | 26.1 | 12 | 35.7 | 46.9 |
| shift | 1,000 | 50.6 | 54.9 | 34.7 | 50.6 | 70.8 |
| loop | 100 | 0 | 0 | 0 | 0 | 0.9 |
| loop | 1,000 | 0 | 0 | 0 | 0 | 9 |

**Cost (zipf, 50,000 keys)**

| policy | ns per access | M accesses/s | bytes per entry |
|---|---|---|---|
| fifo | 138 | 7.3 | 123 |
| lru | 166 | 6 | 123 |
| lfu | 639 | 1.6 | 133 |
| sieve | 92 | 10.8 | 131 |

Measured 2026-12-25 on AMD Ryzen 7 7445HS w/ Radeon 740M Graphics, 12 logical CPUs, 15.3 GB, Windows_NT 10.0.26300, Node.js v24.16.0, with the project's containers running.
<!-- /results -->

An earlier version found the FIFO and LRU victim with `map.keys().next()`. V8 walks over deleted slots to reach the first key, so an access cost 2,473 ns for FIFO and 1,446 ns for LRU in the same benchmark. Linked lists fixed this.

## Limits

- All operations are O(1), except that SIEVE's hand can sweep several entries (amortised O(1)). LFU still finds its victim through a `Set` iterator and has the cost described above.
- Capacity counts entries, not bytes. There is no expiry; the product cache adds its own.
- Each API process has its own cache. Prices and stock are never cached in it.
- Workloads in the benchmark are generated. The DEV panel uses real accesses.
