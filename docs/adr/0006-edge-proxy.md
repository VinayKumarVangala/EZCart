# ADR 0006: Caddy as the public entry point

**Context.** The browser must use one origin so that the session cookie is first-party. Next.js rewrites can proxy `/api`.

**Problem.** Testing showed that a Next.js rewrite forwards a client's own `X-Forwarded-For` unchanged and does not add the real address. A client could choose its rate-limit identity, including for sign-in attempts.

**Options.** Accept it; limit only by account; a custom Next.js server; a reverse proxy.

**Decision.** Caddy in front. It overwrites the header, terminates TLS and balances API replicas. The API trusts exactly `TRUSTED_PROXY_HOPS` hops.

**Consequences.** One more small container. The rewrite remains for development only, where the API and web ports must not be exposed.
