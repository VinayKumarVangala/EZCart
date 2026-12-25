# Repository map

```text
apps/
  api-gateway/      NestJS API, worker, migrate and seed entry points
  web/              Next.js application for all four roles
services/           identity, catalogue, order, delivery, promotion, search-integration
packages/
  ad-pack/  api-rate-manager/  cache-policy-analyzer/  dup-check/  nearest-place-finder/
  search-smart-adapter/   client for the SearchSmart service
  contracts/              request schemas and event definitions
  shared/                 configuration, database, messaging, logging, metrics, resilience
infrastructure/
  render/           single-container image for Render, with render.yaml in the root
  database/         migrations and seed data
  docker/           API and web images, edge configuration
  monitoring/       Prometheus and Grafana
benchmarks/results/ saved measurements
tests/              integration suites, the API load test and the Render smoke test
scripts/            setup, backup, SearchSmart export, benchmarks
docs/               start with ARCHITECTURE.md
```

## Differences from the layout proposed in AGENTS.md

| Proposed | Actual | Why |
|---|---|---|
| `apps/admin` | a section of `apps/web` | shares session, components and origin |
| `packages/observability`, `packages/security` | `packages/shared`, and the gateway | small, and used together |
| `benchmarks/<component>` | beside each package; results in `benchmarks/results` | stays with the code it measures |
| `infrastructure/redis`, `messaging`, `deployment` | `docker-compose.yml` | configuration is a few lines |
| `tests/contract`, `tests/end-to-end` | inside `tests/integration` | they need the same running stack |
| `LICENSE` | absent | the owner's decision |
