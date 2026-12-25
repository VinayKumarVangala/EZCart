# NearestPlaceFinder in EZ Cart

Internals, alternatives and results: [component README](../../packages/nearest-place-finder/README.md).

| Caller | Places | Freshness | Fallback |
|---|---|---|---|
| Catalogue Service: stores near a customer | active stores | index reloaded when older than 5 seconds | the same query in PostGIS |
| Delivery Service: partners near a store | free, online partners | read and indexed for each assignment round | none needed; a delivery waits and is retried every 3 seconds |

Delivery Service takes the nearest candidate and claims it with a conditional update. If another worker claimed that partner first, it tries the next.

PostGIS uses the same sphere (`use_spheroid = false`), so the fallback returns the same order.
