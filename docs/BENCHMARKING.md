# Benchmarking

```powershell
npm run bench
```

runs every component benchmark, one at a time because running them together distorts timings. `node scripts/benchmarking/run-all.mjs ad-pack` runs one. Results, with the environment they came from, are saved in [benchmarks/results](../benchmarks/results).

## Method

- Inputs come from seeded generators, so runs repeat exactly.
- Each measurement follows unrecorded warm-up runs. Tables report medians, with p95 or p99 where there are enough samples.
- Memory is the growth in heap plus array buffers after a forced collection, with the structure still referenced.
- Alternatives run in the same process on the same input, and results are checked for correctness first.

## Load test

```powershell
node tests/performance/api-load.mjs http://127.0.0.1:4000/v1 8 16
```

This is a closed loop on one machine that also runs every container, so it shows relative cost and stability, not production capacity. It calls the API directly and spreads requests over many simulated client addresses, so rate limiting stays on and is part of the cost, but does not refuse the load.

### Load test results

<!-- results:api-load -->
**16 concurrent clients, 8s per case**

| case | requests/s | ms p50 | ms p95 | ms p99 | errors |
|---|---|---|---|---|---|
| search, repeated queries | 444 | 35.5 | 48.9 | 60.2 | {} |
| search, distinct queries | 115 | 129.7 | 204.3 | 293.1 | {} |
| suggest | 591 | 24.8 | 41.9 | 62.5 | {} |
| home | 534 | 28.9 | 38.6 | 51.6 | {} |

Measured 2026-12-25 on AMD Ryzen 7 7445HS w/ Radeon 740M Graphics, 12 logical CPUs, 15.3 GB, Windows_NT 10.0.26300, Node.js v24.16.0, with the project's containers running.
<!-- /results -->

No request failed. The API used 361 MB of resident memory at the end, without the heap limit it has in its container. Search with new queries is slowest because each one asks SearchSmart and PostgreSQL; repeated queries come from the cache.

## Reading results

Differences under about 10% are noise on a laptop. Docker Desktop adds network latency that a Linux host does not have.
