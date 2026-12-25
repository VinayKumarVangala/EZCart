# ApiRateManager in EZ Cart

Internals, alternatives and results: [component README](../../packages/api-rate-manager/README.md). This page covers its place in the system.

`AccessGuard` in the [gateway](../../apps/api-gateway/src/http.ts) runs before every route. It checks the address policy and, where a route has one, its own policy in a single Redis call. State changes by signed-in users are then checked against a per-user policy. Policies are listed in [SECURITY.md](../SECURITY.md#rate-policies).

| Situation | Behaviour |
|---|---|
| Allowed | `RateLimit-*` headers describe the policy closest to its limit |
| Refused | 429 with `Retry-After`; counted by policy |
| Redis unavailable | per-process limits; Redis is tried again every 2 seconds |

To change an allowance, edit `POLICIES` and the table in SECURITY.md.
