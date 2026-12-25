# AGENTS.md — EZ Cart

**Project:** EZ Cart  
**Document Type:** Central AI Agent Instructions and Engineering Governance  
**Applies To:** Claude Code, Codex, Cursor, and all other AI coding agents

---

# 1. Project Identity and Objective

EZ Cart is a production-oriented hyperlocal commerce and discovery platform connecting:

- Customers
- Merchants
- Delivery partners
- Platform administrators

The platform aims to provide product discovery, catalogue management, nearby merchant discovery, promotional campaign allocation, order management, and delivery coordination.

The system incorporates five independently maintainable algorithmic components and an existing optimized SearchSmart implementation.

The objective is to build a coherent, modular, secure, scalable, observable, and maintainable application rather than a collection of disconnected algorithm demonstrations.

This document is the central development instruction for every AI agent working on EZ Cart.

**Mandatory instruction:** Every agent must read this file before making changes and consult the relevant detailed documentation before implementing or modifying a component.

# 2. Core Engineering Principles

All development must follow these principles:

1. **Best practical engineering:** Select the most appropriate algorithms, data structures, architecture, and technologies for actual requirements and workloads.
2. **Modularity:** Keep business logic and algorithmic logic independently maintainable and testable.
3. **Production readiness:** Prioritize correctness, security, reliability, observability, maintainability, and operational simplicity.
4. **Evidence-based optimization:** Validate performance claims using reproducible benchmarks and measurements.
5. **Future extensibility:** Make it possible to improve, replace, or extend components without unnecessary system-wide rewrites.
6. **Documentation-first decisions:** Document meaningful architectural and implementation decisions.
7. **Preservation of existing work:** Inspect existing repositories and code before changing, replacing, or migrating implementations.
8. **Controlled complexity:** Do not introduce unnecessary services, infrastructure, dependencies, or distributed-system overhead.
9. **Resource awareness:** Design for bounded CPU, memory, storage, connections, and concurrency.
10. **Correctness before performance:** Never sacrifice correctness, security, or data integrity for a performance improvement.

The initial algorithm specifications supplied for the five algorithmic components are functional baselines, not permanent implementation restrictions.

Agents should research suitable approaches, evaluate alternatives, and implement the best practical solution. Further optimization remains permitted whenever justified by research, actual workload requirements, benchmarks, or subsequent user direction.

Do not interpret an earlier implementation decision as a permanent prohibition against future improvements.

# 3. Critical Development Boundaries

## 3.1 SearchSmart — Existing Optimized Implementation

The user has already implemented an optimized SearchSmart version.

**Local reference repository:**

`D:\PROJECTS\SearchSmart`

This repository is an existing source of implementation and architectural reference. It must be inspected before implementing SearchSmart integration in EZ Cart.

Agents must:

- Inspect the complete repository structure.
- Read its README and architecture documentation.
- Examine the backend implementation and APIs.
- Understand its indexing, retrieval, ranking, and search workflows.
- Inspect its data structures, dependencies, configuration, and tests.
- Understand how the implementation is executed and deployed.
- Identify its integration requirements.
- Evaluate which existing code can be reused or adapted.
- Identify compatibility issues with EZ Cart.
- Document the integration architecture and any required changes.

Agents may reuse or adapt appropriate code from the local repository after inspecting its architecture and implementation.

However:

- Do not independently redesign SearchSmart's internal architecture.
- Do not replace its optimized algorithms with a speculative alternative.
- Do not rewrite working components merely to fit a preferred architecture.
- Do not make internal optimization changes without the user's guidance.
- Do not silently remove existing functionality.

If an improvement is identified, document the opportunity, supporting evidence, and expected trade-offs. Obtain the user's direction before changing SearchSmart internals.

SearchSmart must have a clear integration boundary within EZ Cart.

The initial integration may use an adapter or dedicated integration service, depending on the inspected implementation and deployment requirements.

See `docs/SEARCHSMART.md`.

## 3.2 The Other Five Algorithmic Components

The following components must be developed as independently maintainable modules:

1. ApiRateManager
2. CachePolicyAnalyzer
3. AdPack
4. DupCheck
5. NearestPlaceFinder

For these components, agents must:

- Understand the original functional requirements.
- Research suitable algorithms and data structures.
- Evaluate relevant production alternatives.
- Select the best justified implementation.
- Implement correctness tests.
- Benchmark relevant workloads.
- Document architecture and implementation details.
- Explain the selected approach and its trade-offs.
- Keep the implementation extensible for future improvements.

The initial algorithm descriptions are starting requirements. They must not prevent agents from implementing a more suitable approach when technical evidence supports it.

## 3.3 Business Services and Algorithmic Components Are Different

Do not confuse an algorithmic package with a complete business microservice.

Examples:

- ApiRateManager provides rate-limiting logic; the API Gateway owns request routing and gateway policies.
- CachePolicyAnalyzer evaluates cache policies; Redis is the shared caching infrastructure.
- AdPack performs campaign allocation; Promotion Service owns campaign lifecycle and business rules.
- DupCheck provides probabilistic duplicate screening; Catalogue Service owns authoritative catalogue records and database verification.
- NearestPlaceFinder performs spatial lookup; Delivery Service or Catalogue Service consumes its capabilities.
- SearchSmart provides search functionality; Catalogue Service owns authoritative product information.

Maintain these responsibility boundaries.

# 4. Product Workflows

## 4.1 Product Discovery

Expected workflow:

1. Customer submits a search request.
2. API Gateway validates the request and applies rate limiting.
3. SearchSmart retrieves and ranks relevant products.
4. Cache infrastructure serves eligible cached information.
5. Catalogue Service supplies authoritative product information.
6. NearestPlaceFinder identifies relevant nearby merchants.
7. AdPack optionally selects eligible sponsored placements.
8. The result aggregation layer returns the response to the frontend.

Organic search results must remain available if the advertising subsystem is unavailable.

Search failure must have an explicitly documented fallback where feasible.

## 4.2 Merchant Catalogue Ingestion

Expected workflow:

1. Merchant submits catalogue information.
2. Catalogue Service validates the request.
3. DupCheck performs probabilistic pre-screening.
4. The authoritative database verifies duplicate status.
5. Catalogue Service stores the valid record.
6. Events notify relevant downstream components.
7. Search indexes and caches are updated through appropriate workflows.
8. The ingestion result is returned.

A Bloom Filter must never be treated as authoritative proof that a record is a duplicate.

## 4.3 Order and Delivery

Expected workflow:

1. Customer creates an order.
2. Order Service validates and persists it.
3. An event is published for downstream processing.
4. Delivery Service identifies eligible nearby delivery partners.
5. Assignment logic selects a suitable partner.
6. Delivery and order states are updated through controlled transitions.
7. Customers and merchants receive appropriate status information.

## 4.4 Promotion Allocation

Expected workflow:

1. Merchant or administrator creates a campaign.
2. Promotion Service validates eligibility and budget.
3. AdPack evaluates eligible campaigns.
4. Selected campaigns and allocation details are persisted.
5. Sponsored placements become available to the discovery workflow.

Campaign allocation must respect budget, eligibility, and business constraints.

# 5. Repository Architecture

## 5.1 Initial Architecture Decision

Use a **modular monorepo** as the initial repository structure.

Each component must have:

- A defined responsibility.
- An independent implementation boundary.
- Its own tests.
- Its own README and architecture explanation.
- Its own benchmark instructions where applicable.
- Clearly defined APIs or integration contracts.
- Minimal unnecessary coupling.

A modular monorepo does not mean all components must run inside one process.

Components may be independently built, executed, deployed, and scaled when the architecture requires it.

Do not create separate Git repositories for every component merely because they are described as microservices.

Extract a component into an independent repository only when there is a meaningful reason involving deployment independence, ownership, release management, security isolation, scaling, or operational requirements.

Document such decisions through an ADR.

## 5.2 Proposed Repository Structure

```text
ez-cart/
│
├── AGENTS.md
├── README.md
├── LICENSE
├── .gitignore
├── .env.example
├── docker-compose.yml
│
├── apps/
│   ├── web/
│   ├── admin/
│   └── api-gateway/
│
├── services/
│   ├── identity-service/
│   ├── catalogue-service/
│   ├── order-service/
│   ├── delivery-service/
│   ├── promotion-service/
│   └── search-integration-service/
│
├── packages/
│   ├── api-rate-manager/
│   ├── cache-policy-analyzer/
│   ├── ad-pack/
│   ├── search-smart-adapter/
│   ├── dup-check/
│   ├── nearest-place-finder/
│   │
│   ├── shared/
│   ├── contracts/
│   ├── observability/
│   └── security/
│
├── infrastructure/
│   ├── docker/
│   ├── database/
│   ├── redis/
│   ├── messaging/
│   ├── monitoring/
│   └── deployment/
│
├── benchmarks/
│   ├── api-rate-manager/
│   ├── cache-policy-analyzer/
│   ├── ad-pack/
│   ├── dup-check/
│   └── nearest-place-finder/
│
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── SERVICE_BOUNDARIES.md
│   ├── DATA_MODEL.md
│   ├── API_CONTRACTS.md
│   ├── EVENT_CATALOG.md
│   ├── SECURITY.md
│   ├── DEPLOYMENT.md
│   ├── OBSERVABILITY.md
│   ├── BENCHMARKING.md
│   ├── DEVELOPMENT_WORKFLOW.md
│   ├── TESTING_STRATEGY.md
│   ├── REPO_MAP.md
│   ├── STATUS.md
│   ├── DECISIONS.md
│   ├── KNOWN_ISSUES.md
│   ├── SEARCHSMART.md
│   │
│   ├── algorithms/
│   │   ├── API_RATE_MANAGER.md
│   │   ├── CACHE_POLICY_ANALYZER.md
│   │   ├── AD_PACK.md
│   │   ├── DUP_CHECK.md
│   │   └── NEAREST_PLACE_FINDER.md
│   │
│   ├── optimization/
│   │   ├── OPTIMIZATION_REGISTER.md
│   │   └── OPTIMIZATION_METHODOLOGY.md
│   │
│   └── adr/
│
├── scripts/
│   ├── development/
│   ├── testing/
│   └── benchmarking/
│
├── tests/
│   ├── integration/
│   ├── end-to-end/
│   ├── contract/
│   └── performance/
│
└── .github/
    ├── workflows/
    └── pull_request_template.md
```

This is a proposed target structure, not an assertion that these files already exist.

During repository reconnaissance, inspect the actual repository and adapt the layout to existing code where appropriate.

Do not force the repository into this structure if doing so would introduce unnecessary migrations or break existing functionality.

`docs/REPO_MAP.md` must represent the actual repository structure after inspection.

# 6. Component-Level Documentation Requirements

Every algorithmic component must have its own detailed README.

Example:

```text
packages/
└── api-rate-manager/
    ├── README.md
    ├── src/
    ├── tests/
    ├── benchmarks/
    └── package configuration
```

The component README and corresponding central architecture document must explain:

1. Component purpose.
2. Responsibilities and scope.
3. Functional requirements and use cases.
4. Internal architecture.
5. Selected algorithms and data structures.
6. Alternatives considered.
7. Why the selected approach was chosen.
8. Time and space complexity.
9. Memory and execution characteristics.
10. Concurrency and process-safety considerations.
11. APIs and integration contracts.
12. Error handling and fallback behavior.
13. Security considerations.
14. Test coverage and correctness guarantees.
15. Benchmark methodology and actual results.
16. Limitations and trade-offs.
17. Potential future improvements.

## 6.1 Implementation and Optimization Explanation

Every README must clearly explain:

- What was implemented.
- How it works internally.
- Why this approach was selected.
- What alternatives were evaluated.
- How it compares with relevant alternatives.
- Which workloads it is designed for.
- Where it performs better or worse.
- What limitations remain.

Do not use unsupported claims such as "fastest", "most optimized", or "production-grade" without suitable evidence.

Separate theoretical complexity from measured performance.

## 6.2 Benchmark Requirements

Where relevant, report:

| Metric | Required information |
|---|---|
| Execution time | Actual measurements |
| Throughput | Operations or requests per second |
| Memory | Heap, external, RSS, or peak memory |
| Workload | Input size and distribution |
| Correctness | Accuracy and validation results |
| Latency | Median, p95 and p99 where meaningful |
| CPU | Utilization or processing characteristics |
| Comparison | Baseline and alternative implementations |

Benchmark documentation must include:

- Commands to reproduce measurements.
- Runtime and dependency versions.
- Hardware and environment details.
- Workload generation method.
- Warm-up and measurement methodology.
- Number of repetitions.
- Statistical reporting where meaningful.

Do not compare implementations using materially different test conditions.

# 7. Algorithmic Component Requirements

## 7.1 ApiRateManager

Initial approaches:

- Fixed Window Counter.
- Sliding Window Counter.
- Token Bucket.

Evaluate other suitable production approaches where justified.

Consider:

- Boundary bursts.
- Distributed request coordination.
- Atomic counter updates.
- Time synchronization.
- Key expiration.
- User-, IP-, tenant-, and route-level policies.
- Policy configuration.
- Concurrency.
- Fail-open versus fail-closed behavior.
- Memory consumption.
- Request throughput and latency.

The component must integrate cleanly with API Gateway policies.

Maintain its implementation details and benchmark results in:

`packages/api-rate-manager/README.md`

`docs/algorithms/API_RATE_MANAGER.md`

## 7.2 CachePolicyAnalyzer

Initial approaches:

- FIFO.
- LRU.
- LFU.

Evaluate:

- Recency-biased workloads.
- Zipfian and skewed workloads.
- Cache capacity.
- Hit and miss rates.
- Memory overhead.
- Eviction complexity.
- Workload sensitivity.
- Concurrency and consistency requirements.

Keep custom cache algorithm implementations separate from production Redis infrastructure.

Do not claim that custom cache policies control Redis eviction unless an actual integration implements that behavior.

Documentation:

- `packages/cache-policy-analyzer/README.md`
- `docs/algorithms/CACHE_POLICY_ANALYZER.md`

## 7.3 AdPack

Initial approaches:

- Greedy value/cost baseline.
- 0/1 Knapsack dynamic programming.

Evaluate:

- Budget constraints.
- Revenue maximization.
- Campaign eligibility.
- Placement constraints.
- Selection reconstruction.
- Input scale.
- Runtime and memory trade-offs.
- Campaign allocation correctness.

If a different optimization strategy better satisfies actual constraints, document and implement it.

Documentation:

- `packages/ad-pack/README.md`
- `docs/algorithms/AD_PACK.md`

## 7.4 DupCheck

Initial approaches:

- Bloom Filter.
- Hash Set.

Evaluate:

- False-positive probability.
- Memory requirements.
- Insert and lookup performance.
- Expected dataset size.
- Hash-function selection.
- Filter lifecycle and resizing.
- Concurrency.
- Authoritative database verification.

The Bloom Filter must be treated as a probabilistic pre-check, never as authoritative duplicate verification.

Documentation:

- `packages/dup-check/README.md`
- `docs/algorithms/DUP_CHECK.md`

## 7.5 NearestPlaceFinder

Initial approaches:

- Grid-based spatial index.
- Linear scan.

Evaluate:

- k-nearest-neighbor correctness.
- Geographic coordinate handling.
- Dataset distribution.
- Grid cell sizing.
- Index update cost.
- Query complexity.
- Dense and sparse regions.
- Boundary cases.
- Accuracy and distance calculations.

A grid-based implementation promising exact k-nearest-neighbor results must preserve exactness.

It must not stop merely because it has found k candidates. It may stop only when the minimum possible distance to every unvisited cell exceeds the current kth-nearest distance.

PostGIS may be used as an authoritative spatial baseline or production implementation where appropriate.

The custom implementation must remain independently testable.

Documentation:

- `packages/nearest-place-finder/README.md`
- `docs/algorithms/NEAREST_PLACE_FINDER.md`

# 8. Optimization Across the Entire Application

Optimization is not restricted to the five algorithmic components.

Agents must identify worthwhile improvements across:

- Frontend rendering and network usage.
- API response time.
- Database queries and indexing.
- Caching.
- Search integration.
- Spatial queries.
- Background processing.
- Event handling.
- Service communication.
- Container configuration.
- Resource consumption.
- Security.
- Observability.
- Deployment and recovery.

Implement an optimization when it is justified, safe, compatible with the architecture, and verifiable.

For every meaningful optimization:

1. Identify the bottleneck or engineering problem.
2. Establish the current behavior or baseline.
3. Research possible solutions.
4. Evaluate trade-offs.
5. Select an appropriate solution.
6. Implement the change.
7. Add or update tests.
8. Benchmark or otherwise verify the result.
9. Document the change in the relevant component.
10. Update the central optimization register.
11. Update architecture documentation if system boundaries or decisions change.

Do not make speculative changes that reduce correctness, security, maintainability, or reliability.

## 8.1 Central Optimization Register

Maintain:

`docs/optimization/OPTIMIZATION_REGISTER.md`

This document must map every algorithmic component and every other meaningful system-level optimization.

Initial structure:

| Component | Repository location | Optimization | Previous approach | Current approach | Evidence | Documentation |
|---|---|---|---|---|---|---|
| ApiRateManager | packages/api-rate-manager | To be recorded | Baseline | Selected implementation | Benchmarks | Component README |
| CachePolicyAnalyzer | packages/cache-policy-analyzer | To be recorded | Baseline | Selected implementation | Benchmarks | Component README |
| AdPack | packages/ad-pack | To be recorded | Baseline | Selected implementation | Benchmarks | Component README |
| SearchSmart | Existing repository / adapter | User-guided integration | Existing implementation | To be inspected | Integration tests | SEARCHSMART.md |
| DupCheck | packages/dup-check | To be recorded | Baseline | Selected implementation | Benchmarks | Component README |
| NearestPlaceFinder | packages/nearest-place-finder | To be recorded | Baseline | Selected implementation | Benchmarks | Component README |
| API Gateway | apps/api-gateway | To be recorded | Initial design | Selected implementation | Load tests | Relevant documentation |
| Frontend | apps/web | To be recorded | Initial design | Selected implementation | Performance checks | Relevant documentation |
| Database | infrastructure/database | To be recorded | Initial design | Selected implementation | Query analysis | DATA_MODEL.md |
| Messaging | infrastructure/messaging | To be recorded | Initial design | Selected implementation | Integration tests | EVENT_CATALOG.md |

Add further rows for other optimized services, infrastructure, and application components.

The register must be updated when meaningful changes are implemented. Do not list an optimization as completed until it has actually been implemented and validated.

# 9. Central Architecture Documentation

`docs/ARCHITECTURE.md` is the authoritative high-level architecture document.

It must include:

1. Product overview.
2. System context and actors.
3. High-level architecture diagram.
4. Frontend and backend architecture.
5. Service responsibilities.
6. Algorithmic component responsibilities.
7. Service communication patterns.
8. Database and data ownership.
9. Event-driven workflows.
10. Security boundaries.
11. Failure handling and resilience.
12. Scaling strategy.
13. Observability.
14. Deployment architecture.
15. Architecture decisions and trade-offs.
16. Optimization register and component mapping.

## 9.1 Mandatory Final Section: Optimization and Implementation Mapping

At the end of `docs/ARCHITECTURE.md`, include:

**Optimization and Implementation Mapping**

This section must map:

- All five algorithmic components.
- SearchSmart and its integration.
- Every other meaningful optimization introduced across EZ Cart.

For each entry, include:

- Component or system area.
- Actual repository location.
- Responsibility.
- Selected approach.
- Main optimization or design decision.
- Relevant README or architecture document.
- Benchmark or validation reference.
- Current implementation status.

The mapping must be updated whenever relevant implementation changes occur.

The architecture document must never become inconsistent with the actual source code.

# 10. Technology and Infrastructure Guidelines

Use these as initial technology preferences, subject to repository reconnaissance and documented architectural decisions.

| Area | Preferred direction |
|---|---|
| Frontend | Next.js and TypeScript |
| Backend | Node.js and NestJS where suitable |
| Primary database | PostgreSQL |
| Spatial data | PostGIS where appropriate |
| Cache | Redis |
| Messaging | RabbitMQ initially |
| Containers | Docker and Docker Compose |
| Monitoring | Prometheus and Grafana |
| Tracing | OpenTelemetry |
| CI/CD | GitHub Actions |
| Search | Existing SearchSmart implementation and adapter |

Prefer open-source technologies and free tiers where feasible.

Do not introduce a technology merely because it is popular. Evaluate operational complexity, resource requirements, licensing, ecosystem maturity, and project needs.

# 11. Frontend and User Experience

The application should behave and look like a normal commercial product.

Prioritize:

- Clear navigation.
- Responsive layouts.
- Consistent design language.
- Readable typography.
- Accessible interactions.
- Useful empty states.
- Loading and error states.
- Stable layouts.
- Sensible pagination.
- Appropriate image optimization.
- Clear customer, merchant, delivery, and administrator experiences.

Avoid cluttered interfaces and unnecessary technical information in normal application mode.

## 11.1 DEV Panel

Provide a small, discreet **DEV** toggle in the application interface.

When enabled, it should open a right-side drawer.

The panel should expose relevant technical information, including:

- Algorithm selected.
- Baseline or alternative comparison.
- Execution time.
- Memory usage where measurable.
- Workload size.
- Request or operation count.
- Correctness and validation status.
- Cache hit/miss statistics where relevant.
- Search and spatial query measurements.
- Relevant backend diagnostic information.

The panel must display real measurements from the running implementation.

Never fabricate, hardcode, or simulate performance metrics and present them as actual results.

Requirements:

- Restrict access to authorized users.
- Keep it separate from normal customer-facing functionality.
- Do not expose credentials, secrets, personal information, or sensitive internal data.
- Avoid materially affecting normal application performance.
- Clearly distinguish unavailable measurements from zero-valued measurements.
- Do not expose internal diagnostics to ordinary production users.
- Ensure that disabling the panel restores the normal interface.

The DEV panel is a diagnostic and demonstration interface, not a substitute for production monitoring.

# 12. Performance and Engineering Checklist

Apply the following where relevant. Do not implement a feature mechanically when it does not fit the component.

## 12.1 Performance

1. Redis caching where appropriate.
2. Search input debouncing.
3. Lazy-loaded images.
4. WebP or other suitable image formats.
5. API pagination.
6. N+1 query elimination.
7. Brotli compression where appropriate.

## 12.2 User Experience

8. Skeleton loaders.
9. Optimistic UI where safe.
10. Layout-shift prevention.
11. Responsive design.
12. Meaningful empty states.
13. Smooth and restrained page transitions.

## 12.3 Security

14. Argon2id for password hashing.
15. Server-side API key and secret handling.
16. Role-based access control.
17. SQL injection prevention.
18. API rate limiting.
19. Secure cookies.

Also implement appropriate CSRF, XSS, SSRF, file-upload, tenant-isolation, and authorization protections.

## 12.4 Scalability

20. Horizontal scaling.
21. Background job queues for heavy tasks.
22. Stateless application servers where practical.
23. Load balancing.
24. Circuit breakers.
25. Idempotency keys for retryable operations.

## 12.5 Reliability

26. Automated database backups.
27. Structured logging.
28. OpenTelemetry tracing.
29. API timeouts.
30. Integration tests.
31. Automated deployment rollback strategy.
32. p95 and p99 latency monitoring.

# 13. Security and Data Protection

Security must be considered throughout design and implementation.

Implement and verify:

- Authentication and authorization.
- Argon2id password hashing.
- RBAC and resource-level access control.
- Secure session and cookie handling.
- Server-side secret management.
- Input validation.
- Parameterized database queries.
- Rate limiting.
- CSRF and XSS protection.
- SSRF protection where outbound URL fetching exists.
- Secure file uploads.
- Tenant isolation.
- Audit logs for sensitive operations.
- Least-privilege service permissions.
- Container and dependency security.

Never commit secrets, production credentials, private keys, tokens, or real user data.

Do not trust frontend authorization alone. Enforce permissions at the backend.

# 14. Resource Management and Docker

All application and infrastructure containers must have intentional resource limits.

Requirements:

- Define reasonable CPU and memory limits.
- Prevent containers from consuming the entire host machine.
- Configure database and cache memory budgets.
- Configure application worker and connection-pool limits.
- Avoid excessive parallelism.
- Provide health checks.
- Use restart policies appropriately.
- Separate development, staging, and production configurations.
- Document resource requirements.
- Verify stability under constrained resources.

Do not increase resource limits merely to hide inefficient implementations.

Resource limits must be based on actual application requirements and the expected deployment environment.

# 15. Reliability and Distributed System Requirements

## 15.1 Idempotency

Retryable operations must support idempotency whenever duplicate execution could create incorrect outcomes.

Examples:

- Order creation.
- Payment-related operations, if introduced.
- Catalogue ingestion.
- Campaign allocation.
- Delivery assignment.
- Event consumers.

Use idempotency keys, unique constraints, transaction boundaries, or other suitable mechanisms.

Document idempotency behavior in API and event contracts.

## 15.2 Event Processing

Assume that messages may be delivered more than once.

Implement:

- Idempotent consumers.
- Retry policies.
- Dead-letter handling.
- Correlation IDs.
- Event versioning.
- Appropriate transaction and outbox patterns where required.

Do not assume exactly-once delivery without a technically justified implementation.

## 15.3 Failure Handling and Fallbacks

Optional services must not unnecessarily break core application functionality.

Examples:

- AdPack unavailable: return organic search results.
- Search integration unavailable: use an explicitly documented fallback where feasible.
- Spatial index unavailable: use an appropriate authoritative or brute-force fallback where feasible.
- Cache unavailable: fall back to authoritative data sources with suitable overload protection.

Fallbacks must preserve correctness, be observable, and avoid creating uncontrolled load.

## 15.4 API and Service Communication

Define:

- API timeouts.
- Connection limits.
- Retry policies.
- Circuit-breaker behavior.
- Error contracts.
- Correlation and trace propagation.
- Authentication between services.
- Versioning and compatibility rules.

Avoid retry storms and unbounded queues.

# 16. Multi-Agent Development and Orchestration

Use multiple agents when workstreams are sufficiently independent to benefit from parallel development.

Do not create agents merely to increase the agent count.

## 16.1 Agent Hierarchy

### Coordinator / Supervisor Agent

Responsible for:

- Understanding the complete project.
- Reading architecture and development documents.
- Breaking work into tasks.
- Assigning agents.
- Defining interfaces and acceptance criteria.
- Managing branch assignments.
- Reviewing agent changes.
- Resolving integration conflicts.
- Running integration and regression tests.
- Updating documentation and checkpoints.
- Reporting overall progress.

### Specialist Agents

May be assigned to:

- Frontend.
- API Gateway.
- Individual backend services.
- Individual algorithmic components.
- Infrastructure.
- Testing.
- Security.
- Observability.
- Documentation.

Each specialist must work within its assigned scope and communicate interface changes before implementation.

## 16.2 Parallel Work Rules

Before assigning parallel tasks, the coordinator must verify:

- Dependencies are understood.
- File ownership is clear.
- Shared contracts are defined.
- Conflicting modifications are unlikely.
- Integration order is documented.

If two tasks depend on an unfinished interface, establish the contract first.

Avoid assigning multiple agents to modify the same files without explicit coordination.

## 16.3 Branch Strategy

These rules are mandatory for everyone who works in this repository.

```text
main
  ├── feat/<short-name>
  ├── fix/<short-name>
  ├── chore/<short-name>
  └── refactor/<short-name>
```

1. **Trunk-based development only.** `main` is the only long-lived branch. It must always be clean, tested, and deployable. Never rename it, and never create permanent environment branches such as `stage`, `staging`, `dev`, or `develop`.
2. **Branch for all new work.** Before starting a feature, fix, or refactor, branch from the latest `main` as `feat/<short-name>`, `fix/<short-name>`, `chore/<short-name>`, or `refactor/<short-name>`.
3. **Never commit directly to `main`.** Work on a short-lived branch, pass the tests and linters, and merge through a pull request. A clean fast-forward or squash merge is acceptable when working solo. Delete the branch after merging.
4. **Environments are not branches.** `staging` and `production` are deployment targets, driven by CI/CD builds or Git tags (`vX.Y.Z`) from `main`.
5. **Commit hygiene.** Use Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`) with atomic, logical commits. Never include AI co-author trailers in commit messages.
6. **Confirm destructive remote changes.** Ask the repository owner before any force-push or remote branch deletion, and show the exact commands first.

When several agents work in parallel:

- Keep each branch to one scope, without unrelated changes.
- The coordinator reviews and tests contributions before merging.
- Agents must not merge into `main` without the coordinator's or repository owner's approval.
- Resolve conflicts through the coordinator rather than overwriting another agent's work.

## 16.4 Coordinator Review

Before integration, the coordinator verifies:

- Scope compliance.
- Code quality.
- Architecture consistency.
- API and event contract compatibility.
- Tests and benchmark evidence.
- Security implications.
- Documentation.
- Resource consumption.
- Regression risk.

The coordinator must not accept an implementation merely because an agent reports that its task is complete.

# 17. Progress Tracking and Checkpoints

Maintain `docs/STATUS.md`.

Every significant task must have an explicit status.

Use:

- `NOT STARTED`
- `IN PROGRESS`
- `BLOCKED`
- `IMPLEMENTED`
- `TESTED`
- `REVIEWED`
- `COMPLETED`

Example:

| Task | Owner | Branch | Status | Validation |
|---|---|---|---|---|
| Repository reconnaissance | Coordinator | main | NOT STARTED | Architecture review |
| SearchSmart inspection | Coordinator / assigned agent | main | NOT STARTED | Integration review |
| Frontend skeleton | Frontend agent | feat/frontend | NOT STARTED | Build and UI checks |
| ApiRateManager | Assigned agent | feat/api-rate-manager | NOT STARTED | Unit tests and benchmarks |
| CachePolicyAnalyzer | Assigned agent | feat/cache-policy-analyzer | NOT STARTED | Unit tests and benchmarks |
| AdPack | Assigned agent | feat/ad-pack | NOT STARTED | Correctness and benchmarks |
| DupCheck | Assigned agent | feat/dup-check | NOT STARTED | Correctness and benchmarks |
| NearestPlaceFinder | Assigned agent | feat/nearest-place-finder | NOT STARTED | Spatial correctness tests |

A task is not complete merely because code has been written.

Completion requires relevant tests, review, documentation, and integration checks.

At every major checkpoint, update:

- Completed tasks.
- Pending tasks.
- Blocked tasks.
- Decisions made.
- Files changed.
- Tests executed.
- Benchmark results.
- Known issues.
- Next steps.

Do not mark unverified work as completed.

# 18. Testing Strategy

Every component must have appropriate tests.

## 18.1 Unit Tests

Validate isolated algorithms, business logic, validation, edge cases, and error handling.

## 18.2 Integration Tests

Validate service-to-service communication, persistence, caching, event processing, and adapters.

## 18.3 Contract Tests

Verify API and event compatibility.

## 18.4 End-to-End Tests

Validate key customer, merchant, delivery, and administrative workflows.

## 18.5 Performance Tests

Measure relevant latency, throughput, memory, CPU, and correctness characteristics.

## 18.6 Security Tests

Validate authentication, authorization, access boundaries, input handling, and common security failure cases.

Do not use benchmark results from an incorrect or unverified implementation.

# 19. CI/CD and Deployment

Establish automated workflows for:

- Formatting and linting.
- Static analysis.
- Unit tests.
- Integration tests.
- Contract tests.
- Build verification.
- Dependency and security checks.
- Container image creation.
- Deployment validation.
- Rollback readiness.

Deployments must be environment-aware.

Maintain separate configurations for development, staging, and production.

Database migrations must be versioned and reviewed.

Avoid destructive migrations without a documented migration and recovery strategy.

# 20. Architecture Decision Records

Maintain `docs/adr/`.

Create an ADR for meaningful decisions involving:

- Service boundaries.
- Repository structure.
- Database ownership.
- Algorithm selection.
- Search integration.
- Caching strategy.
- Messaging.
- Authentication.
- Deployment.
- Scaling.
- Significant dependency changes.

Each ADR should explain:

1. Context.
2. Problem.
3. Options considered.
4. Decision.
5. Rationale.
6. Consequences.
7. Alternatives rejected and why.

Do not create an ADR for every trivial implementation detail.

# 21. Mandatory Documentation Map

The following documents form the expected documentation structure. Agents must consult relevant documents before making changes.

| Document | Responsibility |
|---|---|
| `AGENTS.md` | Central instructions and development governance |
| `README.md` | Project introduction and setup |
| `docs/PRD.md` | Product requirements |
| `docs/ARCHITECTURE.md` | Authoritative system architecture |
| `docs/SERVICE_BOUNDARIES.md` | Responsibilities and service ownership |
| `docs/DATA_MODEL.md` | Data entities and ownership |
| `docs/API_CONTRACTS.md` | API interfaces and schemas |
| `docs/EVENT_CATALOG.md` | Event definitions and processing |
| `docs/SECURITY.md` | Security architecture and controls |
| `docs/DEPLOYMENT.md` | Deployment and environments |
| `docs/OBSERVABILITY.md` | Logs, metrics, traces, and monitoring |
| `docs/BENCHMARKING.md` | Benchmark methodology |
| `docs/DEVELOPMENT_WORKFLOW.md` | Branching and development process |
| `docs/TESTING_STRATEGY.md` | Testing requirements |
| `docs/REPO_MAP.md` | Actual repository structure |
| `docs/STATUS.md` | Checkpoints and progress |
| `docs/DECISIONS.md` | Decision index |
| `docs/KNOWN_ISSUES.md` | Known limitations and issues |
| `docs/SEARCHSMART.md` | SearchSmart inspection and integration |
| `docs/optimization/OPTIMIZATION_REGISTER.md` | All system and component optimizations |
| `docs/optimization/OPTIMIZATION_METHODOLOGY.md` | Optimization evaluation methodology |
| `docs/algorithms/API_RATE_MANAGER.md` | Rate-limiting architecture |
| `docs/algorithms/CACHE_POLICY_ANALYZER.md` | Cache-policy architecture |
| `docs/algorithms/AD_PACK.md` | Campaign allocation architecture |
| `docs/algorithms/DUP_CHECK.md` | Duplicate-screening architecture |
| `docs/algorithms/NEAREST_PLACE_FINDER.md` | Spatial lookup architecture |
| `docs/adr/` | Architecture decision records |

If a required document does not exist, create it when the relevant phase requires it.

Do not assume a document exists merely because it appears in this map.

# 22. Initial Execution Plan

The first phase must establish an accurate understanding of the existing repositories before implementation begins.

## Phase 1 — Repository Reconnaissance

The coordinator must:

1. Inspect the existing EZ Cart repository.
2. Identify existing source code, configuration, dependencies, and documentation.
3. Inspect the local SearchSmart repository at `D:\PROJECTS\SearchSmart`.
4. Understand SearchSmart's architecture, backend, APIs, tests, and execution model.
5. Identify integration requirements and dependencies.
6. Identify existing implementations that should be preserved.
7. Identify architectural conflicts and missing information.
8. Create or update `docs/REPO_MAP.md`.
9. Record findings and unresolved questions.

Do not assume either repository is empty.

Do not copy SearchSmart code before understanding its dependencies, licensing, architecture, and integration requirements.

## Phase 2 — Architecture and Documentation

Prepare or update:

- `docs/PRD.md`
- `docs/ARCHITECTURE.md`
- `docs/SERVICE_BOUNDARIES.md`
- `docs/DATA_MODEL.md`
- `docs/API_CONTRACTS.md`
- `docs/EVENT_CATALOG.md`
- `docs/SECURITY.md`
- `docs/DEPLOYMENT.md`
- `docs/OBSERVABILITY.md`
- `docs/BENCHMARKING.md`
- `docs/DEVELOPMENT_WORKFLOW.md`
- `docs/TESTING_STRATEGY.md`
- `docs/REPO_MAP.md`
- `docs/STATUS.md`
- `docs/DECISIONS.md`
- `docs/KNOWN_ISSUES.md`
- `docs/SEARCHSMART.md`
- `docs/optimization/OPTIMIZATION_REGISTER.md`
- `docs/optimization/OPTIMIZATION_METHODOLOGY.md`
- Relevant algorithm documentation.

Resolve major architectural conflicts before implementation.

## Phase 3 — Project Foundation

Establish:

- Repository structure.
- Workspace and package management.
- Shared configuration.
- Environment configuration.
- Logging.
- Error handling.
- API contracts.
- Docker foundation.
- Database connectivity.
- CI checks.
- Development workflow.

## Phase 4 — Application Skeleton

Develop:

- Frontend application structure.
- Authentication and authorization foundation.
- API Gateway skeleton.
- Core backend service skeletons.
- Database models and migrations.
- Event infrastructure where required.
- Initial user workflows.
- DEV panel foundation.

## Phase 5 — Algorithmic Components

Implement the five algorithmic components using the best justified approaches.

Each component must have:

- Independent implementation.
- Unit tests.
- Benchmarks where applicable.
- Component README.
- Central architecture documentation.
- Integration interface.
- Recorded optimization decisions.

SearchSmart must be integrated using the inspected existing implementation and user-provided guidance.

## Phase 6 — Integration and Verification

Validate:

- End-to-end workflows.
- Service communication.
- Data consistency.
- Idempotency.
- Security boundaries.
- Failure handling.
- Resource limits.
- Performance.
- DEV panel accuracy.
- Documentation consistency.

## Phase 7 — Release Readiness

Update and verify:

- `docs/ARCHITECTURE.md`
- `docs/REPO_MAP.md`
- `docs/STATUS.md`
- `docs/optimization/OPTIMIZATION_REGISTER.md`
- Component READMEs.
- API and event contracts.
- Deployment instructions.
- Known issues.

Ensure the mandatory Optimization and Implementation Mapping at the end of `docs/ARCHITECTURE.md` accurately reflects the final implementation.

# 23. Final Instructions to All Agents

Before implementing any task:

1. Read this `AGENTS.md`.
2. Read relevant architecture and component documentation.
3. Inspect existing code before modifying it.
4. Understand the assigned scope and dependencies.
5. Confirm branch and file ownership.
6. Identify whether the proposed change affects another service or contract.
7. Identify relevant tests and validation requirements.

During implementation:

1. Follow the agreed architecture.
2. Prefer the best practical engineering solution.
3. Preserve unrelated existing functionality.
4. Add appropriate tests.
5. Measure performance when making performance claims.
6. Apply security and resource controls.
7. Update relevant component documentation.
8. Record meaningful optimizations in the central register.
9. Update progress checkpoints.
10. Communicate interface or architectural changes to the coordinator.

Before submitting work:

1. Run relevant tests.
2. Verify build and integration compatibility.
3. Document implementation details and trade-offs.
4. Report modified files.
5. Report benchmark results and their conditions.
6. Identify unresolved issues.
7. Submit a pull request into `main`.

The coordinator is responsible for maintaining consistency between source code, component documentation, the central architecture, optimization mapping, and project status.

**EZ Cart must evolve as one coherent application. Its components must remain independently understandable and maintainable while their integration, security, performance, and operational behavior are validated at the system level.**