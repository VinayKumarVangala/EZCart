# API contracts

Schemas are code: [packages/contracts](../packages/contracts/src/index.ts). Unknown fields in a body are refused.

The browser calls `/api/*` on the site's own origin; the edge maps that to `/v1/*` on the API. A breaking change gets a new version prefix.

## Conventions

| Topic | Rule |
|---|---|
| Session | `ezcart_session` cookie: HttpOnly, SameSite=Lax, Secure on HTTPS, 7 days |
| State changes | Need the header `x-ezcart-csrf: 1`; `Origin`, when present, must match `WEB_ORIGIN` |
| Idempotency | `Idempotency-Key` (8 to 100 of `A-Z a-z 0-9 _ -`) is required where marked **key**. Same key and body returns the first result; same key with another body is 409 `idempotency_mismatch` |
| Errors | `{ "error": { "code", "message", "details?", "correlationId" } }` |
| Correlation | `x-correlation-id` is accepted, returned, logged, and carried into events |
| Rate limits | `RateLimit-Limit`, `RateLimit-Remaining`; 429 adds `Retry-After` |
| Limits | 256 KB bodies, 15 s requests |

## Routes

| Route | Access | Notes |
|---|---|---|
| `POST /v1/auth/register`, `/login`, `/logout`; `GET /v1/auth/me` | public | administrators cannot self-register |
| `GET /v1/home?lat&lng` | public | categories, nearby stores, featured |
| `GET /v1/suggest?q` | public | up to 8 completions |
| `GET /v1/search?q&category&lat&lng&page&pageSize` | public | `correctedTo` is set when a typo was corrected |
| `GET /v1/products/:id?lat&lng` | public | every nearby offer |
| `POST /v1/products/:id/viewed` | signed in | personalisation signal |
| `POST /v1/orders` | customer, **key** | 409 `price_changed`, `items_unavailable`, `store_unavailable` |
| `GET /v1/orders`, `GET /v1/orders/:id`, `POST /v1/orders/:id/cancel` | customer | own orders only |
| `GET`, `PUT /v1/merchant/store` | merchant | |
| `POST /v1/merchant/catalogue` | merchant, **key** | 1 to 500 items |
| `GET /v1/merchant/offers`, `PATCH /v1/merchant/offers/:id` | merchant | |
| `GET /v1/merchant/orders`, `POST /v1/merchant/orders/:id/decision` | merchant | `accept` or `reject` |
| `GET`, `POST /v1/merchant/campaigns` | merchant | new campaigns await review |
| `GET /v1/delivery`, `PUT /v1/delivery/availability`, `POST /v1/delivery/:id/status` | partner | |
| `GET /v1/admin/overview`, `POST /v1/admin/merchants/:id/review`, `POST /v1/admin/campaigns/:id/review` | admin | |
| `POST /v1/admin/allocations` | admin, **key** | charges the selected campaigns once |
| `GET /v1/dev/diagnostics`, `POST /v1/dev/compare` | admin, and `DEV_PANEL_ENABLED` | |
| `GET /health/live`, `/health/ready` | internal | ready means the database answers |

A record belonging to someone else returns 404, so ids cannot be probed.
