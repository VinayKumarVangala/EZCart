# Known issues and limits

## Not yet verified

| Item | Why | To finish |
|---|---|---|
| Running the web image with the latest header and DEV panel changes | it builds in CI, but the development machine's disk is too full to build and run it there; the same code was checked outside a container | `docker compose --profile app up -d --build --wait` |
| Prometheus, Grafana, Jaeger | images not pulled; they need about 1 GB more disk than the development machine had free | `docker compose --profile observability up -d` |
| The live Render service | not deployed yet; the image is tested and `render.yaml` matches Render's schema | follow [RENDER.md](RENDER.md), then check that two networks get separate rate limits |

## Product

- Payment is cash on delivery. No refunds, ratings, email, or password reset.
- Products have category icons, not photographs, because there is no image source.
- Seeded prices come from SearchSmart's generated data and can look odd.
- Distance is a straight line, not travel time.

## Search

- Without SearchSmart, swapped letters such as "strudy" are not corrected.
- Merchants' own products appear in results but not in SearchSmart completions.
- Matches may be up to 60 seconds old if a cache update is lost. Prices and stock are always current.

## Technical

- Running through Next.js alone (`dev:web`) lets a client forge its address. Use the edge anywhere public.
- Memory limits and the DEV panel's figures are per process.
- A very hard ad allocation can occupy one API process for up to a few hundred milliseconds.
- LFU's eviction is not strictly constant time; the application does not use it.
- One database role is shared by all services.
- Images and containers need about 4 GB of disk. Docker stops responding, and can damage its storage, if the drive holding its data fills up.
- There is no licence file; the owner needs to choose one.
