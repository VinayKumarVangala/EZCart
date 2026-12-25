/**
 * Boundary to the existing SearchSmart service, which runs unmodified.
 *
 * SearchSmart is an autocomplete engine over its own dictionary. Its term-to-product links are loose
 * (the brand term "Samsung" can carry an unrelated product id), so this adapter exposes product ids
 * only as ranking hints. The catalogue decides whether a product matches a query.
 */
import { createHmac } from 'node:crypto';
import { AppError, CircuitBreaker, diagnostics, logger, metrics } from '@ezcart/shared';
import { z } from 'zod';

const Candidate = z.object({
  termId: z.number(),
  text: z.string(),
  productId: z.number(),
  category: z.string(),
  termType: z.string(),
  explanation: z.string().nullish(),
});
const Metrics = z.object({
  latencyNanos: z.number(),
  retrievalNanos: z.number(),
  candidateCount: z.number(),
  termsScanned: z.number(),
  trieNodesVisited: z.number(),
  cacheHit: z.boolean(),
  typoFallbackUsed: z.boolean(),
});
const Response = z.object({ normalizedQuery: z.string(), suggestions: z.array(Candidate), metrics: Metrics });
const Comparison = z.object({ linear: Response, smart: Response });
const Summary = z.object({ seed: z.number(), uniqueTermCount: z.number(), productCount: z.number(), ready: z.boolean() });

export interface SearchHints {
  /** The query after SearchSmart's typo correction; equals the input when nothing was corrected. */
  query: string;
  corrected: boolean;
  suggestions: { termId: number; text: string; category: string }[];
  /** SearchSmart product ids in rank order. Hints only; empty if the datasets do not match. */
  productRefs: number[];
}

export interface AdapterOptions {
  /** Empty when SearchSmart is not deployed: every call then takes the fallback without trying. */
  baseUrl: string;
  secret: string;
  /** Dataset the EZ Cart catalogue was seeded from. Product ids are ignored if SearchSmart differs. */
  dataset: { seed: number; uniqueTermCount: number };
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class SearchSmartAdapter {
  readonly breaker = new CircuitBreaker('searchsmart', 5, 5_000);
  private datasetOk: boolean | null = null;
  private readonly fetch: typeof fetch;

  constructor(private readonly o: AdapterOptions) {
    this.fetch = o.fetch ?? fetch;
  }

  /** Never throws. Returns null when SearchSmart is unavailable, and callers use the database path. */
  async search(query: string, userId: string | null, sessionId?: string): Promise<SearchHints | null> {
    if (!this.o.baseUrl) return null;
    const started = performance.now();
    try {
      const params = new URLSearchParams({ q: query, limit: '20', userId: this.pseudonym(userId) });
      if (sessionId) params.set('sessionId', this.pseudonym(sessionId));
      const r = await this.breaker.run(async () => {
        this.datasetOk ??= await this.checkDataset();
        return Response.parse(await this.json(`/api/v1/search/smart?${params}`));
      });
      diagnostics.record('SearchSmart', {
        algorithm: r.metrics.cacheHit ? 'lru-cache' : 'radix-trie',
        ms: performance.now() - started,
        workload: this.o.dataset.uniqueTermCount,
        detail: {
          engineMs: r.metrics.latencyNanos / 1e6,
          candidates: r.metrics.candidateCount,
          trieNodesVisited: r.metrics.trieNodesVisited,
          cacheHit: r.metrics.cacheHit,
          typoFallback: r.metrics.typoFallbackUsed,
        },
      });
      return {
        query: r.metrics.typoFallbackUsed ? correctedQuery(r.suggestions, query) : query,
        corrected: r.metrics.typoFallbackUsed && r.suggestions.length > 0,
        suggestions: r.suggestions.map(({ termId, text, category }) => ({ termId, text, category })),
        productRefs: this.datasetOk ? [...new Set(r.suggestions.map((s) => s.productId).filter((id) => id > 0))] : [],
      };
    } catch (err) {
      metrics.fallback.inc({ component: 'searchsmart' });
      if (this.breaker.state === 'closed') logger.warn({ err: (err as Error).message }, 'searchsmart request failed; using database search');
      return null;
    }
  }

  /** Feeds a chosen product back for personalisation. Best effort. */
  async recordSelection(userId: string, productRef: number): Promise<void> {
    if (!this.o.baseUrl) return;
    await this.breaker
      .run(() => this.json('/api/v1/search/selection', { userId: this.pseudonym(userId), productId: productRef }))
      .catch(() => metrics.fallback.inc({ component: 'searchsmart' }));
  }

  /** Runs both SearchSmart engines on one query, for the DEV panel. */
  async compare(query: string) {
    if (!this.o.baseUrl) throw new AppError(503, 'unavailable', 'SearchSmart is not configured');
    const r = Comparison.parse(await this.breaker.run(() => this.json(`/api/v1/search/compare?limit=10&q=${encodeURIComponent(query)}`)));
    return { linear: r.linear.metrics, smart: r.smart.metrics };
  }

  /**
   * Guests share SearchSmart's neutral "anonymous" profile, because it keeps every profile in memory
   * without a bound. Signed-in users get a keyed hash, so no EZ Cart identifier leaves the platform.
   */
  private pseudonym(id: string | null): string {
    return id === null ? 'anonymous' : createHmac('sha256', this.o.secret).update(id).digest('hex').slice(0, 24);
  }

  private async checkDataset(): Promise<boolean> {
    const s = Summary.parse(await this.json('/api/v1/catalog/summary'));
    const ok = s.seed === this.o.dataset.seed && s.uniqueTermCount === this.o.dataset.uniqueTermCount;
    if (!ok) logger.warn({ expected: this.o.dataset, actual: s }, 'searchsmart dataset differs from the seeded catalogue; ignoring its product ids');
    return ok;
  }

  private async json(path: string, body?: object): Promise<unknown> {
    const r = await this.fetch(this.o.baseUrl + path, {
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 400),
      ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    if (!r.ok) throw new Error(`searchsmart responded ${r.status}`);
    return r.json();
  }
}

/** SearchSmart reports a corrected prefix only inside its explanation text; else use its top term. */
function correctedQuery(suggestions: z.infer<typeof Candidate>[], original: string): string {
  const top = suggestions[0];
  if (!top) return original;
  return /→ "([^"]+)"/.exec(top.explanation ?? '')?.[1]?.trim() || top.text;
}
