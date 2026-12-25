# Security

| Threat | Control | Verified by |
|---|---|---|
| Stolen password database | Argon2id, 19 MiB, t=2, p=1 | security suite |
| Stolen session table | 256-bit random tokens, stored as SHA-256 | security suite |
| Password guessing | 10 sign-in attempts a minute per address; identical answers and work for unknown emails | security suite |
| Hashing used for denial of service | 4 hashes at a time, 60 queued, then 503 | unit test |
| Forged client address | The edge replaces `X-Forwarded-For`, on Render with Cloudflare's visitor address; the API trusts a fixed number of hops | security suite, edge check, Render CI job |
| CSRF | SameSite=Lax, a custom header, and an `Origin` check | security suite |
| Privilege escalation | One global guard; role on the route; the store is read from the session, never the request | role matrix test |
| Reading others' records | Ownership is part of every query; mismatches return 404 | security suite |
| SQL injection | Parameters everywhere; search text is reduced to letters and digits before `to_tsquery` | hostile-input test |
| XSS | React escaping, no raw HTML, Content-Security-Policy | |
| Data leaks | Generic 500 body; logs redact credentials and omit query strings, which hold locations | security suite |
| SSRF | No endpoint fetches a user-supplied URL | |
| Excess input | 256 KB body, bounded arrays, strings and pages; statement timeout 5 s | security suite |
| Container escape | Non-root, all capabilities dropped, read-only root for API and worker, no-new-privileges | Compose file |

SearchSmart receives a keyed hash of the user id and never a name, email or location.

Sensitive actions (reviews, allocations, order decisions, registrations, failed sign-ins) are written to `platform.audit_log`.

## Rate policies

| Policy | Allowance | Key |
|---|---|---|
| ip | 600 a minute, burst 120 | address, every request |
| search | 240 a minute, burst 40 | address |
| auth | 10 a minute | address |
| write | 60 a minute, burst 20 | user, state changes |
| diagnostics | 60 a minute, burst 20 | address |

## Secrets

`npm run setup` writes random values to `.env`, which Git ignores. Production secrets belong in the host's secret store. Nothing secret is built into an image.

## Known gaps

- With `SEED_DEMO_DATA=true`, one password opens every demo account, including the administrator. It must have at least 20 characters in production.
- The CSP allows inline scripts, because Next.js prerenders its bootstrap inline.
- No email verification, password reset, second factor or per-account lockout.
- All services share one database role. Separate roles per schema would enforce the boundaries that are now convention.
- Traffic between containers is not encrypted.
