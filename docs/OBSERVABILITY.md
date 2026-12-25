# Observability

**Logs** are JSON on stdout with a `correlationId` that follows a request into the events it causes. Requests are logged at `debug`; 5xx responses at `error`.

**Metrics** are at `/metrics` on port 9464 (9465 for a worker on the host), a separate port that is never published.

| Metric | Use |
|---|---|
| `http_request_duration_seconds` | latency percentiles and error rate by route |
| `component_duration_seconds` | each algorithmic component |
| `fallback_total` | any increase means something is degraded |
| `rate_limited_total`, `cache_requests_total`, `events_total` | by policy, cache, and consumer outcome |

**Traces** use OpenTelemetry and are off until `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` is set. HTTP and PostgreSQL spans are recorded, and events carry the trace into the worker.

```powershell
docker compose --profile observability up -d
```

Grafana is on port 3001 with an "EZ Cart" dashboard, Prometheus on 9090, Jaeger on 16686. For containers set `OTEL_CONTAINER_ENDPOINT=http://jaeger:4318/v1/traces`.

## Worth an alert

- 5xx above 1% of requests, or p99 above 1 s, for 5 minutes
- `events_total{outcome="dead"}` increasing
- `fallback_total` increasing for 5 minutes
- rows in `platform.outbox` unpublished for over a minute

Alert rules are not configured; there is no notification channel to send them to yet.

## DEV panel

Administrators see a DEV button when `DEV_PANEL_ENABLED=true`. It shows measurements from the running API process, and runs comparisons on demand. Each comparison says whether it used live data or generated input. A missing value reads "not measured", never zero. It covers one API process since it started; use Prometheus for history.
