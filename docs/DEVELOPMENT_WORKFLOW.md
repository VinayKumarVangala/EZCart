# Development workflow

`main` is released, `staging` integrates, and `feature/*` branches start from `staging` and return to it by pull request. Only the release owner promotes `staging` to `main`.

## Daily commands

| Command | Does |
|---|---|
| `npm run infra:up` | start PostgreSQL, Redis, RabbitMQ, SearchSmart |
| `npm run build` | compile packages, services and API |
| `npm run migrate`, `npm run seed` | prepare the database |
| `npm run start:api`, `npm run start:worker`, `npm run dev:web` | run the application |
| `npm run test:unit`, `npm run test:integration` | tests |
| `npm run lint`, `npm run format:check`, `npm run typecheck:web` | static checks |
| `npm run bench` | component benchmarks; run them on an idle machine |

## Adding things

- **An endpoint:** schema in `packages/contracts`, method in the owning service, route in `controllers.ts` with `@Roles` and, if needed, `@Limit`. Add it to the role matrix in `security.test.mjs`.
- **An event:** schema in `EVENTS`, `publish(tx, …)` in the same transaction as the change, a consumer in the reacting service, and a row in [EVENT_CATALOG.md](EVENT_CATALOG.md).
- **A migration:** the next numbered file. Never edit one that has been released.
- **An optimisation:** follow [OPTIMIZATION_METHODOLOGY.md](optimization/OPTIMIZATION_METHODOLOGY.md).

Before a pull request, run the checks above and update the documents your change affects, including [STATUS.md](STATUS.md).
