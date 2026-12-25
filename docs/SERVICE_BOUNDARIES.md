# Service boundaries

Services are workspace packages with one owner per database schema. Two processes run them: `api` and `worker` ([ADR 0001](adr/0001-modular-monorepo-two-processes.md)). A service never queries another service's schema; it calls the owner's class or consumes its events.

| Service | Owns | Uses |
|---|---|---|
| [identity-service](../services/identity-service) | `identity`: users, sessions | |
| [catalogue-service](../services/catalogue-service) | `catalogue`: merchants, products, offers, ingestions | DupCheck, NearestPlaceFinder |
| [order-service](../services/order-service) | `orders`: orders, items, history | catalogue-service, inside its own transaction |
| [delivery-service](../services/delivery-service) | `delivery`: partners, deliveries | NearestPlaceFinder; order events |
| [promotion-service](../services/promotion-service) | `promotion`: campaigns, allocations | AdPack |
| [search-integration-service](../services/search-integration-service) | nothing persistent | SearchSmart adapter, catalogue, promotions, CachePolicyAnalyzer |
| [api-gateway](../apps/api-gateway) | HTTP, sessions cookie, policies, composition | every service, ApiRateManager |
| [shared](../packages/shared) | `platform`: outbox, processed events, audit log | |

Algorithm packages have no runtime dependencies and know nothing about HTTP, SQL or each other.

## Why orders call the catalogue directly

Stock must fall in the same transaction that creates the order, or two customers can buy the last item. `CatalogueService.reserve(tx, …)` runs the catalogue's own SQL inside the order's transaction. Splitting the two into separate databases would need a reservation saga; that cost is not justified now.
