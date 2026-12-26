# EZ Cart

Shop from stores near you. Customers search and order from nearby stores, merchants manage catalogues and promotions, partners deliver, and administrators run the platform.

**Live demo:** https://ezcart-7z0n.onrender.com (free hosting: the first visit after a quiet spell takes about 40 seconds)

## Run it

Needs Node.js 24, Docker with about 4 GB of free disk, and the [SearchSmart](docs/SEARCHSMART.md) repository beside this one.

```powershell
npm ci
```

```powershell
npm run setup
```

```powershell
docker compose --profile app up -d --build --wait
```

The site is at http://localhost:3000. To add demo stores, products and accounts:

```powershell
npm run build
```

```powershell
npm run seed
```

Sign in as `customer@`, `merchant1@`, `partner1@` or `admin@ezcart.test`. The password is `DEMO_PASSWORD` in `.env`.

To work on the code, see [DEVELOPMENT_WORKFLOW.md](docs/DEVELOPMENT_WORKFLOW.md).

## How it is built

TypeScript throughout: Next.js, NestJS, PostgreSQL with PostGIS, Redis and RabbitMQ. Five algorithm packages can be used and tested on their own:

| Package | Does |
|---|---|
| [api-rate-manager](packages/api-rate-manager) | rate limiting |
| [cache-policy-analyzer](packages/cache-policy-analyzer) | cache eviction policies, compared on real access traces |
| [ad-pack](packages/ad-pack) | choosing campaigns within a budget |
| [dup-check](packages/dup-check) | duplicate screening |
| [nearest-place-finder](packages/nearest-place-finder) | exact nearest-place search |

## Documents

[Architecture](docs/ARCHITECTURE.md) · [Requirements](docs/PRD.md) · [Status](docs/STATUS.md) · [Known issues](docs/KNOWN_ISSUES.md) · [Security](docs/SECURITY.md) · [Deployment](docs/DEPLOYMENT.md) · [Deploying on Render](docs/RENDER.md) · [Decisions](docs/DECISIONS.md) · [Repository map](docs/REPO_MAP.md)

Contributors start with [AGENTS.md](AGENTS.md).
