# Deploying on Render

[`render.yaml`](../render.yaml) creates everything on free plans: one web service running the proxy, website, API and worker, a PostgreSQL 17 database with PostGIS, and a Key Value (Redis) cache. RabbitMQ comes from CloudAMQP, because Render does not offer it.

## Before you start

- A Render account connected to GitHub.
- No other free PostgreSQL or Key Value in the same Render workspace. Render allows one of each.
- A free RabbitMQ instance from [CloudAMQP](https://www.cloudamqp.com): choose the free shared plan and copy its **AMQP URL**, which starts with `amqps://`.

## Deploy

1. In Render choose **New > Blueprint** and pick this repository, branch `main`.
2. When asked for `RABBITMQ_URL`, paste the CloudAMQP address.
3. Apply. The first start also creates the tables and demo data.
4. Open the service's `https://….onrender.com` address.
5. Sign in as `admin@ezcart.test`, `customer@ezcart.test`, `merchant1@ezcart.test` or `partner1@ezcart.test`. All share the `DEMO_PASSWORD` shown under the service's **Environment** tab. Render generated it. Keep it private: it opens the administrator account too.

## Settings

| Variable | Set by | Notes |
|---|---|---|
| `RABBITMQ_URL` | you | Without a working address orders are stored but no delivery partner is assigned |
| `DATABASE_URL`, `REDIS_URL` | Blueprint | private addresses |
| `PSEUDONYM_SECRET`, `DEMO_PASSWORD` | Render | random; changing `DEMO_PASSWORD` later does not change existing accounts |
| `SEED_DEMO_DATA` | Blueprint, `true` | set `false` before the first deploy for a shop without demo accounts |
| `WEB_ORIGIN` | automatic | set it only for a custom domain, for example `https://shop.example.com`. Sign-in then works only on that domain |
| `SEARCHSMART_URL` | optional | address of a SearchSmart service, without a trailing slash |
| `DEV_PANEL_ENABLED` | Blueprint, `false` | `true` shows diagnostics to administrators |

Leave `PORT` alone. Do not raise the instance count without checking the database's connection limit: each container uses up to 14.

A shop without demo data has no administrator, because administrators cannot register themselves. Register an account, then run this against the database:

```sql
UPDATE identity.users SET role = 'admin' WHERE lower(email) = lower('you@example.com');
```

## Limits of the free plans

- The service sleeps after 15 minutes without visitors, and the next visit waits while it starts: 33 seconds in the CI test, and probably longer on Render. Orders are not processed while it sleeps; they continue when it wakes.
- **The database expires 30 days after it is created**, and is deleted 14 days later unless upgraded. Free databases have no backups.
- The cache can be emptied at any time. That is safe: it holds only copies and rate limits.
- To keep the service awake, change `plan` in `render.yaml` for the service and the database.

## SearchSmart

It is off by default, and search uses PostgreSQL. Typing mistakes still work, except swapped letters such as "strudy". To add it, deploy the SearchSmart repository as its own Docker web service on port 10000 and set `SEARCHSMART_URL`. This has not been tried on Render. On a free plan it would sleep too, and EZ Cart would use PostgreSQL until it woke.

## If something goes wrong

| Symptom | Likely cause |
|---|---|
| Log says `Invalid environment` | the named variable is missing |
| `rabbitmq unavailable` repeats | wrong `RABBITMQ_URL` |
| "Request origin could not be verified" | `WEB_ORIGIN` differs from the address in the browser |
| Demo data incomplete | the first start was interrupted. Delete the database and sync the Blueprint again |

`/healthz` answers as soon as the API runs. It does not check the database, so an outage there shows an error instead of restarting the service.

## How it was tested

The `render` CI job builds this image and runs it with 512 MB and 0.1 CPU against PostgreSQL, Redis and RabbitMQ. It loads the site, searches, signs in, places an order, waits for a partner, checks that forged addresses cannot avoid rate limits, then stops and restarts it. In the first run the container used 158 MB, was ready 39 seconds after its first start including demo data, and stopped in 1 second. It cannot test Render's own proxies or CloudAMQP.
