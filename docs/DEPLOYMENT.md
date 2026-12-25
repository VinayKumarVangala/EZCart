# Deployment

This page covers Docker Compose on your own host. For Render, see [RENDER.md](RENDER.md).

## Environments

| | Development | Staging and production |
|---|---|---|
| Apps | on the host, `npm run start:*` | containers, `--profile app` |
| Entry point | Next.js on 3000, which proxies `/api` | Caddy (`edge`) |
| `NODE_ENV` | development | production, which refuses to seed demo accounts unless `SEED_DEMO_DATA=true` |
| DEV panel | on | set `DEV_PANEL_ENABLED=false` |
| Secrets | generated `.env` | host secret store |

Never expose the Next.js or API port directly in production: rate limits rely on the edge to state the client address.

## Containers

```powershell
npm run setup
docker compose --profile app up -d --build --wait
```

`migrate` runs first and the API starts only if it succeeds. The site is on `http://localhost:3000`, or `EDGE_PORT`.

For a public host set `EDGE_ADDRESS` to the domain, `WEB_ORIGIN` to its `https://` origin, and publish ports 80 and 443 on `edge`. Caddy obtains certificates.

## Resources

| Container | Memory limit | CPU limit | Internal budget |
|---|---|---|---|
| postgres | 512 MB | 2 | 128 MB shared buffers, 50 connections |
| searchsmart | 512 MB | 1.5 | 320 MB heap, set by its own image |
| rabbitmq | 384 MB | 1 | |
| api | 384 MB | 1.5 | 224 MB heap, 12 connections |
| web | 384 MB | 1 | 224 MB heap |
| worker | 256 MB | 0.75 | 6 connections |
| redis | 128 MB | 0.5 | 64 MB, `volatile-lru` |
| edge | 96 MB | 0.5 | |
| prometheus, grafana, jaeger | 256 MB each | 0.5 each | optional profile |

The application needs about 2.6 GB at its limits. Build images one at a time on machines with less than 8 GB for Docker.

## Scaling

`docker compose --profile app up -d --scale api=2` adds replicas behind the edge. They are stateless: sessions are in PostgreSQL and limits in Redis. Workers can also be scaled, because the outbox and assignment queries skip locked rows. PostgreSQL has 50 connections: each API uses up to 12 and each worker 6.

## Backup and restore

```powershell
npm run backup
```

```powershell
npm run backup:verify
```

The first writes a compressed dump to `backups/` and keeps the newest 14. The second restores the newest dump into a scratch database, compares row counts, and drops it. Schedule both with the host's scheduler and copy dumps off the machine.

## Rollback

Tag images by commit. To roll back, start the previous tag; migrations are additive, so the previous release keeps working on the newer schema. If a release fails its health check, `--wait` exits non-zero and the deploy script should start the previous tag.
