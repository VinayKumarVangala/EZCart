# Optimisation register

**Measured** means a reproducible command and a saved result. **Verified** means behaviour was tested, without a speed claim. Results are in the component READMEs and [benchmarks/results](../../benchmarks/results).

## Components

| Component | Location | Previous or baseline | Current | Evidence | Status |
|---|---|---|---|---|---|
| ApiRateManager | [packages/api-rate-manager](../../packages/api-rate-manager/README.md) | fixed window: 200 of 200 requests admitted across a boundary at a limit of 100 | GCRA with burst 20: 22 admitted | benchmark; concurrency test | Measured; slower per decision in process than the baselines |
| CachePolicyAnalyzer | [packages/cache-policy-analyzer](../../packages/cache-policy-analyzer/README.md) | LRU 26.2% hits, Zipf workload, capacity 100 | SIEVE 38.4% (optimum 47.1%) | benchmark | Measured |
| FIFO and LRU eviction | same | victim from `map.keys().next()`: 2,473 and 1,446 ns per access | linked list: 138 and 166 ns | benchmark before and after | Measured |
| AdPack | [packages/ad-pack](../../packages/ad-pack/README.md) | greedy, suboptimal in 70% to 84% of random instances | exact Pareto dynamic programming | benchmark; exhaustive-search test | Measured |
| AdPack when capped | same | greedy fallback: at least 31% to 42% of optimum on hard inputs | Lagrangian start: at least 79% to 93% | benchmark before and after | Measured |
| DupCheck | [packages/dup-check](../../packages/dup-check/README.md) | hash set: 256 MB for a million keys | scalable Bloom filter: 3.7 MB, with slower lookups | benchmark | Measured |
| NearestPlaceFinder | [packages/nearest-place-finder](../../packages/nearest-place-finder/README.md) | linear scan: 7,134 µs over 100,000 places | exact grid: 22.5 µs uniform, 971 µs clustered; slower than a scan at 25 places | benchmark; PostGIS test | Measured |
| SearchSmart | [packages/search-smart-adapter](../../packages/search-smart-adapter/README.md) | the owner's engine | unmodified, behind an adapter | live contract test | Verified |

## System

| Area | Location | Problem | Change | Evidence | Status |
|---|---|---|---|---|---|
| Database: offers for a page | catalogue-service | one query per product | one query per page | code | Implemented |
| Database: partial indexes | [001_initial.sql](../../infrastructure/database/migrations/001_initial.sql) | queues scan growing tables | indexes over pending rows only | none yet | Implemented |
| Search cache | search-integration-service | repeated searches | versioned Redis cache, and identical misses computed once | resilience suite | Verified |
| API image | [api.Dockerfile](../../infrastructure/docker/api.Dockerfile) | 872 MB, included the web application | 344 MB | `docker images` | Measured |
| Edge retries | [Caddyfile](../../infrastructure/docker/Caddyfile) | a request failed when a replica stopped | retry window longer than the dial timeout; 0 failures of 105 requests over 3 stops | manual check | Verified |
| Database outage | shared | generic 500 | 503 with `Retry-After` | unit test, outage check | Verified |
| Compression | gateway | uncompressed JSON | Brotli | response header | Verified |
| Search box | web | a request per keystroke | 150 ms pause; outdated requests cancelled | code | Implemented |
