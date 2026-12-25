import { AsyncLocalStorage } from 'node:async_hooks';
import { Counter, Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';
import { pino } from 'pino';

export const requestContext = new AsyncLocalStorage<{ correlationId: string }>();

export const logger = pino({
  level: process.env['LOG_LEVEL'] ?? 'info',
  redact: { paths: ['password', '*.password', 'token', '*.token', 'cookie', '*.cookie', 'headers', 'email', '*.email'], censor: '[redacted]' },
  mixin: () => ({ correlationId: requestContext.getStore()?.correlationId }),
});

export const registry = new Registry();
collectDefaultMetrics({ register: registry });
const buckets = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
export const metrics = {
  http: new Histogram({
    name: 'http_request_duration_seconds',
    help: 'API latency',
    labelNames: ['method', 'route', 'status'],
    buckets,
    registers: [registry],
  }),
  operation: new Histogram({
    name: 'component_duration_seconds',
    help: 'Algorithmic component latency',
    labelNames: ['component', 'algorithm'],
    buckets: [0.00001, 0.00005, 0.0001, 0.0005, ...buckets],
    registers: [registry],
  }),
  fallback: new Counter({ name: 'fallback_total', help: 'Degraded-mode activations', labelNames: ['component'], registers: [registry] }),
  rateLimited: new Counter({ name: 'rate_limited_total', help: 'Requests refused by policy', labelNames: ['policy'], registers: [registry] }),
  cache: new Counter({ name: 'cache_requests_total', help: 'Cache lookups', labelNames: ['cache', 'result'], registers: [registry] }),
  events: new Counter({ name: 'events_total', help: 'Event handling outcomes', labelNames: ['consumer', 'outcome'], registers: [registry] }),
};

export interface Measurement {
  algorithm: string;
  ms: number;
  /** Size of the data the algorithm worked over. */
  workload: number;
  detail?: Record<string, number | string | boolean>;
}
export interface DiagnosticsSummary {
  component: string;
  operations: number;
  last: Measurement & { at: string };
  p50Ms: number;
  p95Ms: number;
  samples: number;
}

/** Recent real measurements for the DEV panel: a bounded ring per component, nothing synthetic. */
export class Diagnostics {
  private readonly data = new Map<string, { n: number; ring: number[]; last: Measurement & { at: string } }>();
  constructor(private readonly keep = 500) {}
  record(component: string, m: Measurement): void {
    metrics.operation.observe({ component, algorithm: m.algorithm }, m.ms / 1000);
    const last = { ...m, at: new Date().toISOString() };
    const d = this.data.get(component);
    if (!d) this.data.set(component, { n: 1, ring: [m.ms], last });
    else {
      if (d.ring.length < this.keep) d.ring.push(m.ms);
      else d.ring[d.n % this.keep] = m.ms;
      d.n++;
      d.last = last;
    }
  }
  summary(): DiagnosticsSummary[] {
    return [...this.data].map(([component, d]) => {
      const s = d.ring.toSorted((a, b) => a - b);
      const q = (p: number) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]!;
      return { component, operations: d.n, last: d.last, p50Ms: q(0.5), p95Ms: q(0.95), samples: s.length };
    });
  }
}
export const diagnostics = new Diagnostics();
