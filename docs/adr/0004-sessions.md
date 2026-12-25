# ADR 0004: Server-side sessions

**Context.** Four roles use one web application on one origin.

**Options.** JSON Web Tokens; sessions in Redis; sessions in PostgreSQL.

**Decision.** Opaque random tokens in an HttpOnly cookie, stored hashed in PostgreSQL.

**Rationale.** Sign-out must take effect at once, which JWTs cannot do without a server-side list. Redis is a cache here and may be lost; losing it should not sign everyone out. The lookup is one primary-key read.

**Consequences.** One indexed query per signed-in request. Native clients would need a token flow.
