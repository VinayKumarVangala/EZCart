# ApiRateManager

Decides whether a request is within its allowance. The API Gateway owns the policies and the HTTP responses.

## Use

```ts
const limiter = new ResilientLimiter(redisLimiter, new LocalLimiter(), onFallback);
await limiter.consume([
  { key: ip, policy: { name: 'ip', limit: 600, periodMs: 60_000, burst: 120 } },
  { key: ip, policy: { name: 'search', limit: 240, periodMs: 60_000, burst: 40 } },
]); // { allowed, limit, remaining, retryAfterMs, … }
```

## How it works

It uses GCRA (the generic cell rate algorithm). For each key it stores one number: the time at which the key's allowance would be full again. A request moves that time forward by one interval and is refused if it would be more than a burst ahead of now.

- **Atomic.** One Lua script reads and writes all of a request's policies, so concurrent requests cannot both take the last slot.
- **All or nothing.** If any policy refuses, none is charged.
- **One clock.** The script uses Redis's time, so differences between API servers do not matter.
- **Self-cleaning.** Each key expires when its allowance is full again.

## Alternatives

| Algorithm | Trade-off |
|---|---|
| Fixed window | Simplest, but admits up to double around a window boundary |
| Sliding counter | No boundary burst, but an approximation that assumes even traffic |
| Sliding log | Exact, but stores every request |
| Token bucket | Same decisions as GCRA; needs two numbers per key and the same script |

## When Redis fails

Refusing everything would take the site down, and allowing everything would remove protection against password guessing. `ResilientLimiter` instead uses limits kept in each process. With n API processes a client could get up to n times its allowance until Redis returns. Fallbacks are counted in `fallback_total`.

The local limiter holds at most a fixed number of keys, so a flood of addresses cannot exhaust memory.

## Correctness

Decisions are compared with a token bucket on random traffic. An integration test sends 200 concurrent requests from five Redis connections and expects exactly the limit to be admitted.

## Results

<!-- results:api-rate-manager -->
**In process, 10,000 keys**

| algorithm | ns per decision | bytes per busy key | admitted around a boundary (limit 100) |
|---|---|---|---|
| gcra (selected) | 671 | 245 | 100 |
| token bucket | 87 | 102 | 100 |
| fixed window | 49 | 86 | 200 |
| sliding counter | 72 | 93 | 100 |
| sliding log | 93 | 1,214 | 100 |

**Shared through Redis (container limited to 0.5 CPU, via Docker Desktop networking)**

| concurrency | policies per request | decisions/s | ms p50 | ms p95 | ms p99 |
|---|---|---|---|---|---|
| 1 | 1 | 634 | 1.434 | 2.338 | 4.07 |
| 1 | 2 | 664 | 1.408 | 2.068 | 3.229 |
| 50 | 1 | 9,046 | 3.235 | 27.177 | 47.996 |
| 50 | 2 | 7,812 | 3.707 | 42.399 | 48.598 |

Measured 2026-12-25 on AMD Ryzen 7 7445HS w/ Radeon 740M Graphics, 12 logical CPUs, 15.3 GB, Windows_NT 10.0.26300, Node.js v24.16.0, with the project's containers running.
<!-- /results -->

Redis figures include Docker Desktop's networking on this machine, and the Redis container is limited to half a CPU. The network round trip, about 1.4 ms, is nearly the whole cost.

In process, GCRA here is the slowest and, apart from the sliding log, the largest: it checks several policies at once and tracks keys for eviction, which the bare baselines do not. That is acceptable for a fallback at under a microsecond. GCRA was chosen for boundary behaviour and a small atomic script in Redis, not for speed in process.

## Security and limits

- Keys derive from the client address, which is only trustworthy behind the edge proxy. See [ADR 0006](../../docs/adr/0006-edge-proxy.md).
- People behind one shared address share its allowance.
- All keys of one call must be in the same Redis Cluster slot if a cluster is ever used.
