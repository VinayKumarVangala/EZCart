# ADR 0007: One container on Render

**Context.** EZ Cart needs a low-cost public deployment on Render.

**Problem.** Render's free web services cannot receive private traffic, and private services and background workers are paid. The Compose layout needs five separate application containers.

**Options.** Separate paid services; public free services calling each other over the internet; one container with every process.

**Decision.** One container runs Caddy, Next.js, the API and the worker. If one process stops, the container stops and Render restarts it. The visitor's address comes from Cloudflare's `CF-Connecting-IP`, because Render keeps entries that a client adds to `X-Forwarded-For`.

**Consequences.** Processes scale together and share one memory limit, and the whole site sleeps when idle. The code is the same as in the Compose deployment, so splitting it into paid services later needs only configuration. The address header has been tested with simulated requests and needs checking on the live service.
