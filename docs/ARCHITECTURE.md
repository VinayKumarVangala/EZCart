# Architecture

## 1. Product overview

EZ Cart lets customers find products in nearby stores, order from one store, and follow delivery. Merchants manage catalogues and promotions, partners deliver, and administrators approve and monitor. Requirements are in [PRD.md](PRD.md).

## 2. Context and actors

| Actor | Uses | External systems |
|---|---|---|
| Customer, merchant, partner, administrator | one web application, with pages per role | SearchSmart, run unmodified as a container |

There is no payment provider, map service or email provider.

## 3. High-level architecture

```mermaid
flowchart TB
  B[Browser] --> E[Caddy edge]
  E -->|pages| W[web: Next.js]
  E -->|/api| A
  subgraph A[api process]
    G[Gateway: limits, session, roles] --> D[Discovery]
    G --> C[Catalogue]
    G --> O[Orders]
    G --> M[Promotions]
    G --> I[Identity]
    D --> C
    D --> M
    O -->|same transaction| C
  end
  D --> S[SearchSmart]
  A --> P[(PostgreSQL + PostGIS)]
  A --> R[(Redis)]
  subgraph K[worker process]
    X[Outbox relay] --> Q[[RabbitMQ]]
    Q --> H[Delivery and order consumers]
  end
  K --> P
  K --> R
```

## 4. Frontend and backend

- **Web:** Next.js. Pages fetch from `/api` in the browser. Shared state is the session, chosen area and cart. Administration is a section of the same application rather than a separate `apps/admin`, because it shares the session, components and origin and is small.
- **API:** NestJS provides routing, guards and lifecycle. Business logic is in plain TypeScript classes that do not depend on it.
- **Worker:** the same image with a different command.

## 5. Services

Responsibilities and ownership are in [SERVICE_BOUNDARIES.md](SERVICE_BOUNDARIES.md); the reasons for two processes are in [ADR 0001](adr/0001-modular-monorepo-two-processes.md).

## 6. Algorithmic components

Five packages with no knowledge of HTTP, SQL or each other. Section 16 maps them.

## 7. Communication

| Between | How | On failure |
|---|---|---|
| Browser and API | JSON over HTTP, same origin | typed error, [contract](API_CONTRACTS.md) |
| Services in one process | method calls | exception, transaction rolls back |
| API to worker | outbox and RabbitMQ | waits in the outbox |
| API to SearchSmart | HTTP with timeout and circuit breaker | database search |

## 8. Data ownership

One database with a schema per service. See [DATA_MODEL.md](DATA_MODEL.md).

## 9. Event-driven workflow

```mermaid
sequenceDiagram
  participant C as Customer
  participant O as Orders
  participant Q as RabbitMQ
  participant D as Delivery
  C->>O: place order (idempotency key)
  O->>O: reserve stock, save order and event in one transaction
  O-->>C: order placed
  O->>Q: order.placed (relay)
  Q->>D: create delivery, claim the nearest free partner
  D->>Q: delivery.status_changed: assigned
  Note over O,D: store accepts, partner picks up and delivers
  D->>Q: delivery.status_changed: delivered
  Q->>O: update the order
```

Events, retries and guarantees are in [EVENT_CATALOG.md](EVENT_CATALOG.md).

### How a search is answered

1. The gateway checks limits and reads the session.
2. SearchSmart corrects the query and suggests an order. PostgreSQL finds the products that match.
3. The combined match list is cached in Redis for a short time, under a version that changes with the catalogue. Personalised results are not shared.
4. The nearest-store index gives the stores within 10 km. One query loads their offers for the whole page.
5. Relevant sponsored products are added and labelled. If that step fails, it is skipped.

## 10. Security boundaries

Only the edge is reachable from outside. The API trusts the client address the edge states, authenticates each request, and checks role and ownership itself; hiding a page in the browser is convenience, not protection. See [SECURITY.md](SECURITY.md).

## 11. Failure handling

| Lost | Effect | Verified |
|---|---|---|
| SearchSmart | database search, weaker typo correction | resilience suite |
| Redis | no shared cache; limits per process | resilience suite |
| Worker or RabbitMQ | orders are accepted; delivery waits | resilience suite |
| Sponsored products | organic results only | code path only |
| Nearest-store index | PostGIS query | components suite (equivalence) |
| PostgreSQL | requests get 503 with `Retry-After`; readiness fails | unit test; outage check below |

Concurrent identical cache misses are computed once, which protects the database when the cache is lost.

## 12. Scaling

API processes hold no unique state, so they can be added behind the edge. Workers claim rows with `SKIP LOCKED`. PostgreSQL is the shared limit: 50 connections, and one writer. The next steps, when measurements call for them, are PgBouncer, a read replica for discovery, then extracting delivery.

## 13. Observability

See [OBSERVABILITY.md](OBSERVABILITY.md).

## 14. Deployment

Docker Compose, with limits on every container. See [DEPLOYMENT.md](DEPLOYMENT.md).

## 15. Decisions and trade-offs

[DECISIONS.md](DECISIONS.md) lists the ADRs. The main trade-offs:

- One database gives simple, correct transactions, and is a shared point of failure.
- Search correctness is preferred to SearchSmart's raw ranking.
- Matches may be stale for a short time; prices and stock never are.
- Straight-line distance stands in for travel time.

## 16. Optimisation and implementation mapping

Status words are defined in [STATUS.md](STATUS.md). Evidence for each entry is in the [optimisation register](optimization/OPTIMIZATION_REGISTER.md).

| Component | Location | Responsibility | Approach | Main decision | Document | Validation | Status |
|---|---|---|---|---|---|---|---|
| ApiRateManager | [packages/api-rate-manager](../packages/api-rate-manager/README.md) | decide if a request is within limits | GCRA in Redis, local fallback | atomic multi-policy check | [API_RATE_MANAGER](algorithms/API_RATE_MANAGER.md) | oracle tests, README results | TESTED |
| CachePolicyAnalyzer | [packages/cache-policy-analyzer](../packages/cache-policy-analyzer/README.md) | bounded caches and policy comparison | SIEVE for the product cache | constant-time eviction | [CACHE_POLICY_ANALYZER](algorithms/CACHE_POLICY_ANALYZER.md) | oracle tests, README results | TESTED |
| AdPack | [packages/ad-pack](../packages/ad-pack/README.md) | choose campaigns within a budget | Pareto dynamic programming | dominance and bound pruning | [AD_PACK](algorithms/AD_PACK.md) | oracle tests, README results | TESTED |
| DupCheck | [packages/dup-check](../packages/dup-check/README.md) | screen for duplicates | scalable Bloom filter | fixed memory per key; database decides | [DUP_CHECK](algorithms/DUP_CHECK.md) | oracle tests, README results | TESTED |
| NearestPlaceFinder | [packages/nearest-place-finder](../packages/nearest-place-finder/README.md) | exact nearest places | grid with ring search | stops only when provably done | [NEAREST_PLACE_FINDER](algorithms/NEAREST_PLACE_FINDER.md) | oracle tests, README results | TESTED |
| SearchSmart | [packages/search-smart-adapter](../packages/search-smart-adapter/README.md) and its own repository | correct, complete and rank | unmodified service behind an adapter | hints only; the catalogue decides matches | [SEARCHSMART](SEARCHSMART.md) | live contract test | TESTED |
| Discovery | [services/search-integration-service](../services/search-integration-service) | combine search, stores and promotions | versioned cache, one query per page | prices and stock never cached | this document | resilience suite | TESTED |
| Orders | [services/order-service](../services/order-service) | place and track orders | stock and order in one transaction | idempotency keys | [ADR 0001](adr/0001-modular-monorepo-two-processes.md) | workflow suite | TESTED |
| Messaging | [packages/shared](../packages/shared/src/messaging.ts) | deliver events | outbox, RabbitMQ, processed-event table | effects applied once | [EVENT_CATALOG](EVENT_CATALOG.md) | resilience suite | TESTED |
| Edge | [Caddyfile](../infrastructure/docker/Caddyfile) | public entry point | Caddy | states the true client address; retries on another replica | [ADR 0006](adr/0006-edge-proxy.md) | manual checks | TESTED |
| Render deployment | [infrastructure/render](../infrastructure/render), [render.yaml](../render.yaml) | hosting on one web service | one container with four processes | fits Render's free limits | [RENDER.md](RENDER.md), [ADR 0007](adr/0007-render-single-container.md) | `render` CI job | TESTED |
| Tracing | [tracing.ts](../apps/api-gateway/src/tracing.ts) | follow a request into the worker | OpenTelemetry, off by default | loaded before the database driver | [OBSERVABILITY](OBSERVABILITY.md) | tracing suite | TESTED |
