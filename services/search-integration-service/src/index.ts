import type { CatalogueService, NearbyMerchant, Offer, Point, Product } from '@ezcart/catalogue-service';

import type { Actor, SearchQuery } from '@ezcart/contracts';
import { TraceRecorder, createCache } from '@ezcart/cache-policy-analyzer';
import type { PromotionService } from '@ezcart/promotion-service';
import type { SearchSmartAdapter } from '@ezcart/search-smart-adapter';
import { SingleFlight, diagnostics, logger, metrics, notFound, type Consumer, type JsonCache } from '@ezcart/shared';

export const RADIUS_METERS = 10_000;
const MAX_STORES = 50;
const MAX_RESULTS = 240;
const MAX_SPONSORED = 4;
export const PRODUCT_CACHE_SIZE = 1_000;

export interface StoreRef {
  id: string;
  name: string;
  area: string;
  meters: number;
}
export interface ProductCard extends Omit<Product, 'searchRef'> {
  /** Best offer nearby, or null when no store in range has it in stock. */
  offer: { id: string; pricePaise: number; stock: number; store: StoreRef } | null;
  sponsored?: true;
}

interface Match {
  ids: string[];
  correctedTo: string | null;
  engine: 'searchsmart' | 'database';
}

/**
 * Aggregates the discovery workflow. Every optional part degrades on its own: no SearchSmart means
 * database search, no Redis means recomputing, no promotions means organic results only.
 */
export class DiscoveryService {
  /** Canonical product records never change after creation, so this cache needs no invalidation. */
  private readonly products = createCache<Product>('sieve', PRODUCT_CACHE_SIZE);
  readonly productTrace = new TraceRecorder(20_000);
  readonly productCacheStats = { hits: 0, misses: 0 };
  private readonly flight = new SingleFlight();

  constructor(
    private readonly catalogue: CatalogueService,
    private readonly promotions: Pick<PromotionService, 'placements'>,
    private readonly smart: SearchSmartAdapter,
    private readonly cache: JsonCache,
    private readonly versions: { current(): Promise<string>; bump(): Promise<void> },
  ) {}

  async suggest(q: string, actor: Actor | null): Promise<{ suggestions: { text: string; category: string }[]; engine: Match['engine'] }> {
    const hints = await this.smart.search(q, actor?.id ?? null);
    if (hints && hints.suggestions.length > 0)
      return { suggestions: hints.suggestions.slice(0, 8).map(({ text, category }) => ({ text, category })), engine: 'searchsmart' };
    return { suggestions: await this.catalogue.suggest(q, 8), engine: 'database' };
  }

  async search(input: SearchQuery, actor: Actor | null) {
    const started = performance.now();
    const at = { lat: input.lat, lng: input.lng };
    const [match, stores] = await Promise.all([this.match(input.q, input.category ?? null, actor), this.catalogue.nearby(at, RADIUS_METERS, MAX_STORES)]);
    const byStore = new Map(stores.map((s) => [s.id, s]));
    const best = bestOffers(await this.catalogue.offers(match.ids, [...byStore.keys()]), byStore);
    // Stable partition: what the customer can buy now comes first, and relevance order is kept.
    const ordered = [...match.ids.filter((id) => best.has(id)), ...match.ids.filter((id) => !best.has(id))];
    const from = (input.page - 1) * input.pageSize;
    const pageIds = ordered.slice(from, from + input.pageSize);
    const products = await this.loadProducts(pageIds);
    const items = pageIds.flatMap((id) => {
      const p = products.get(id);
      return p ? [card(p, best.get(id), byStore)] : [];
    });
    const categories = new Set(items.map((i) => i.category));
    const sponsored =
      input.page === 1 ? await this.sponsored(byStore, (c) => (input.category ? c === input.category : input.q === '' || categories.has(c))) : [];
    diagnostics.record('Discovery', {
      algorithm: match.engine,
      ms: performance.now() - started,
      workload: ordered.length,
      detail: { stores: stores.length, sponsored: sponsored.length },
    });
    return { items, sponsored, total: ordered.length, page: input.page, pageSize: input.pageSize, correctedTo: match.correctedTo, engine: match.engine };
  }

  async home(at: Point) {
    const [categories, stores] = await Promise.all([this.categories(), this.catalogue.nearby(at, RADIUS_METERS, MAX_STORES)]);
    return {
      categories,
      stores: stores.slice(0, 8).map(storeRef),
      storeCount: stores.length,
      sponsored: await this.sponsored(new Map(stores.map((s) => [s.id, s])), () => true),
    };
  }

  async product(id: string, at: Point) {
    const p = (await this.loadProducts([id])).get(id);
    if (!p) throw notFound('Product');
    const stores = new Map((await this.catalogue.nearby(at, RADIUS_METERS, MAX_STORES)).map((s) => [s.id, s]));
    const offers = (await this.catalogue.offers([id], [...stores.keys()]))
      .map((o) => ({ id: o.id, pricePaise: o.pricePaise, stock: o.stock, store: storeRef(stores.get(o.merchantId)!) }))
      .sort((a, b) => a.pricePaise - b.pricePaise || a.store.meters - b.store.meters);
    return { id: p.id, name: p.name, brand: p.brand, category: p.category, offers };
  }

  async recordSelection(actor: Actor, productId: string): Promise<void> {
    const p = (await this.loadProducts([productId])).get(productId);
    if (p?.searchRef) await this.smart.recordSelection(actor.id, p.searchRef);
  }

  async categories() {
    const key = `categories:${await this.versions.current()}`;
    return this.cached(key, 300, () => this.catalogue.categories());
  }

  /**
   * Matching ids are cached per query and catalogue version. Prices, stock and distance are always
   * read live. Personalised rankings are not shared: signed-in users skip the shared cache.
   */
  private async match(q: string, category: string | null, actor: Actor | null): Promise<Match> {
    const compute = async (): Promise<Match> => {
      const hints = q === '' ? null : await this.smart.search(q, actor?.id ?? null);
      let ids = await this.catalogue.search(q, category, hints?.productRefs ?? [], MAX_RESULTS);
      let correctedTo: string | null = null;
      if (hints?.corrected && hints.query.toLowerCase() !== q.toLowerCase()) {
        const corrected = await this.catalogue.search(hints.query, category, hints.productRefs, MAX_RESULTS);
        if (corrected.length > 0) {
          ids = corrected;
          correctedTo = hints.query;
        }
      }
      return { ids, correctedTo, engine: hints ? 'searchsmart' : 'database' };
    };
    if (actor && q !== '') return compute();
    const key = `match:${await this.versions.current()}:${JSON.stringify([q.toLowerCase(), category])}`;
    return this.cached(key, 60, compute, (m) => m.engine === 'searchsmart' || q === '');
  }

  private async cached<T>(key: string, ttl: number, compute: () => Promise<T>, keep: (v: T) => boolean = () => true): Promise<T> {
    const hit = await this.cache.get<T>(key);
    if (hit !== undefined) return hit;
    return this.flight.run(key, async () => {
      const value = await compute();
      if (keep(value)) await this.cache.set(key, value, ttl);
      return value;
    });
  }

  private async loadProducts(ids: readonly string[]): Promise<Map<string, Product>> {
    const out = new Map<string, Product>();
    const missing: string[] = [];
    for (const id of ids) {
      this.productTrace.record(id);
      const p = this.products.get(id);
      if (p) out.set(id, p);
      else missing.push(id);
    }
    this.productCacheStats.hits += out.size;
    this.productCacheStats.misses += missing.length;
    metrics.cache.inc({ cache: 'product-l1', result: 'hit' }, out.size);
    metrics.cache.inc({ cache: 'product-l1', result: 'miss' }, missing.length);
    if (missing.length > 0)
      for (const p of await this.catalogue.products(missing)) {
        this.products.set(p.id, p);
        out.set(p.id, p);
      }
    return out;
  }

  /** Sponsored items must be in stock at the advertising store, nearby. Failure means no ads. */
  private async sponsored(stores: Map<string, NearbyMerchant>, relevant: (category: string) => boolean): Promise<ProductCard[]> {
    try {
      const slots = (await this.promotions.placements()).filter((p) => stores.has(p.merchantId) && relevant(p.category));
      if (slots.length === 0) return [];
      const offers = await this.catalogue.offers(
        slots.map((s) => s.productId),
        slots.map((s) => s.merchantId),
      );
      const products = await this.loadProducts(slots.map((s) => s.productId));
      return slots
        .flatMap((s) => {
          const offer = offers.find((o) => o.productId === s.productId && o.merchantId === s.merchantId);
          const p = products.get(s.productId);
          return offer && p ? [{ ...card(p, offer, stores), sponsored: true as const }] : [];
        })
        .slice(0, MAX_SPONSORED);
    } catch (err) {
      metrics.fallback.inc({ component: 'promotions' });
      logger.warn({ err: (err as Error).message }, 'promotions unavailable; returning organic results only');
      return [];
    }
  }

  readonly catalogueConsumer: Consumer = {
    name: 'search.catalogue-version',
    types: ['catalogue.changed.v1'],
    handle: async () => {},
    afterCommit: () => this.versions.bump(),
  };
}

const storeRef = (s: NearbyMerchant): StoreRef => ({ id: s.id, name: s.name, area: s.area, meters: s.meters });

function card(p: Product, offer: Offer | undefined, stores: Map<string, NearbyMerchant>): ProductCard {
  return {
    id: p.id,
    name: p.name,
    brand: p.brand,
    category: p.category,
    offer: offer ? { id: offer.id, pricePaise: offer.pricePaise, stock: offer.stock, store: storeRef(stores.get(offer.merchantId)!) } : null,
  };
}

/** Nearest store wins; price breaks ties. */
export function bestOffers(offers: readonly Offer[], stores: ReadonlyMap<string, { meters: number }>): Map<string, Offer> {
  const best = new Map<string, Offer>();
  for (const o of offers) {
    const b = best.get(o.productId);
    const d = stores.get(o.merchantId)!.meters - (b ? stores.get(b.merchantId)!.meters : Infinity);
    if (!b || d < 0 || (d === 0 && o.pricePaise < b.pricePaise)) best.set(o.productId, o);
  }
  return best;
}
