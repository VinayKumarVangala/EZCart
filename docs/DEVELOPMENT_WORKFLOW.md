# Development workflow

`main` is the only long-lived branch and stays deployable. Start each change from the latest `main` on a short-lived `feat/`, `fix/`, `chore/` or `refactor/` branch, return it by pull request, then delete the branch. Staging and production are deployment targets built from `main` or a `vX.Y.Z` tag, not branches. The full rules are in [AGENTS.md](../AGENTS.md#163-branch-strategy).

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
