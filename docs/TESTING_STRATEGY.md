# Testing strategy

| Level | Where | Needs |
|---|---|---|
| Unit | `*.test.ts` beside the code | nothing |
| Integration, contract, security, resilience | [tests/integration](../tests/integration) | `npm run infra:up` |
| Load | [tests/performance](../tests/performance) | the running application |

## Algorithms are checked against an oracle

| Component | Oracle |
|---|---|
| AdPack | exhaustive search over 1,500 random constrained instances, and an independent DP table |
| NearestPlaceFinder | linear scan over six distributions including the poles and the antimeridian; PostGIS on the same sphere |
| CachePolicyAnalyzer | an O(n) reference model for each policy, access by access; exhaustive search for the optimum |
| ApiRateManager | a token bucket for GCRA; 200 concurrent requests from 5 Redis clients for atomicity |
| DupCheck | no false negatives; measured false-positive rate against the target |

## Integration suites

Each file starts its own API and worker with a separate database, Redis database, queue namespace and ports, then removes them. Files run in parallel and never touch development data.

- **workflow:** order to delivery, overselling, idempotency races, price changes, cancellation, partner exclusivity, ingestion, allocation
- **security:** CSRF, role matrix, ownership, sessions, rate limits, forged addresses, hostile input
- **resilience:** no Redis, no SearchSmart, no worker; backlog delivery; duplicates, reordering, poison messages
- **components:** algorithms against real PostGIS and Redis, and the live SearchSmart contract

## Not automated

Browser flows were checked by hand; there is no Playwright suite. CI cannot reach the SearchSmart checkout, so its live contract test is skipped there.
