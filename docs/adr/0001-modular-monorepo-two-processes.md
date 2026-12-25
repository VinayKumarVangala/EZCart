# ADR 0001: Modular monorepo, two processes

**Context.** The brief lists six services plus a gateway. They are built by a small team and must run on one ordinary machine.

**Problem.** Keep responsibilities separate without paying for distribution before it is needed.

**Options.**
1. Seven deployable services with their own databases.
2. One process for everything.
3. Independent packages composed into an `api` and a `worker` process.

**Decision.** Option 3. Each service is a workspace package that owns a database schema. Asynchronous steps already go through RabbitMQ.

**Rationale.** Order creation needs stock and order rows to commit together, which option 1 turns into a saga. Seven Node.js processes would also use several times the memory for the same work. A separate worker keeps event handling and assignment from affecting request latency, and lets each scale alone.

**Consequences.** One deployment, simple transactions, no network calls between services. The boundaries depend on review rather than the network. All services share a release cycle and a database.

**Rejected.** Option 1 for its operational cost now. Option 2 because background work would compete with requests.

**Extract a service when** it needs its own scaling, release cycle, team or security isolation. Start with delivery, which already communicates only through events.
