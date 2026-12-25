import { createHash } from 'node:crypto';
import type { IngestItem } from '@ezcart/contracts';
import { ScalableBloomFilter, productFingerprint } from '@ezcart/dup-check';
import { GridIndex, haversineMeters, type Point } from '@ezcart/nearest-place-finder';
import { audit, conflict, diagnostics, forbidden, invalid, logger, metrics, notFound, publish, SingleFlight, type Database, type Tx } from '@ezcart/shared';

export interface Merchant extends Point {
  id: string;
  name: string;
  area: string;
  status: 'pending' | 'active' | 'suspended';
}
export interface NearbyMerchant extends Merchant {
  meters: number;
}
export interface Product {
  id: string;
  name: string;
  brand: string;
  category: string;
  searchRef: number | null;
}
export interface Offer {
  id: string;
  productId: string;
  merchantId: string;
  pricePaise: number;
  stock: number;
}
export interface IngestResult {
  received: number;
  productsCreated: number;
  offersCreated: number;
  offersUpdated: number;
  /** Items repeated within the same request; the last occurrence wins. */
  repeatedInRequest: number;
  screening: { definitelyNew: number; sentToDatabase: number; falsePositives: number };
}
export interface OrderLine {
  offerId: string;
  productId: string;
  name: string;
  unitPricePaise: number;
  quantity: number;
}

const PRODUCT = 'p.id, p.name, p.brand, p.category, p.search_ref AS "searchRef"';
const MERCHANT = 'id, name, area, lat, lng, status';
const MERCHANT_INDEX_TTL_MS = 5_000;

export class CatalogueService {
  private screen = new ScalableBloomFilter(5_000, 0.001);
  private index = new GridIndex<Merchant>();
  private indexAt = 0;
  private readonly flight = new SingleFlight();

  constructor(private readonly db: Database) {}

  /** Rebuilds the duplicate screen from the authoritative table. Called at startup and daily. */
  async rebuildScreen(): Promise<void> {
    const rows = await this.db.query<{ fingerprint: string }>('SELECT fingerprint FROM catalogue.products');
    const next = new ScalableBloomFilter(Math.max(5_000, rows.length * 2), 0.001);
    for (const r of rows) next.add(r.fingerprint);
    this.screen = next;
  }

  // Merchants -----------------------------------------------------------------------------------

  async merchantOf(userId: string): Promise<Merchant | null> {
    return (await this.db.query<Merchant>(`SELECT ${MERCHANT} FROM catalogue.merchants WHERE owner_user_id = $1`, [userId]))[0] ?? null;
  }

  async requireMerchant(userId: string): Promise<Merchant> {
    const m = await this.merchantOf(userId);
    if (!m) throw conflict('no_store', 'Set up your store first');
    return m;
  }

  /** Moving or renaming an approved store keeps its approval; suspension also survives edits. */
  async saveMerchant(userId: string, input: { name: string; area: string; lat: number; lng: number }): Promise<Merchant> {
    const [m] = await this.db.query<Merchant>(
      `INSERT INTO catalogue.merchants (owner_user_id, name, area, lat, lng) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (owner_user_id) DO UPDATE SET name = excluded.name, area = excluded.area, lat = excluded.lat, lng = excluded.lng
       RETURNING ${MERCHANT}`,
      [userId, input.name, input.area, input.lat, input.lng],
    );
    this.indexAt = 0;
    return m!;
  }

  async listMerchants(): Promise<Merchant[]> {
    return this.db.query<Merchant>(`SELECT ${MERCHANT} FROM catalogue.merchants ORDER BY (status = 'pending') DESC, name LIMIT 200`);
  }

  async reviewMerchant(actorId: string, id: string, status: 'active' | 'suspended'): Promise<Merchant> {
    const [m] = await this.db.query<Merchant>(`UPDATE catalogue.merchants SET status = $2 WHERE id = $1 RETURNING ${MERCHANT}`, [id, status]);
    if (!m) throw notFound('Store');
    await audit(this.db, actorId, `merchant.${status}`, id);
    this.indexAt = 0;
    return m;
  }

  /**
   * Active merchants within a radius, nearest first. Uses the in-memory grid, refreshed every few
   * seconds, and falls back to PostGIS if the index cannot be used.
   */
  async nearby(at: Point, maxMeters: number, limit: number): Promise<NearbyMerchant[]> {
    try {
      await this.refreshIndex();
      const t = performance.now();
      const r = this.index.nearest(at, { k: limit, maxMeters });
      diagnostics.record('NearestPlaceFinder', {
        algorithm: r.stats.mode === 'grid' ? 'exact-grid-rings' : 'linear-scan',
        ms: performance.now() - t,
        workload: this.index.size,
        detail: { found: r.neighbors.length, cells: r.stats.cells, distanceChecks: r.stats.candidates },
      });
      return r.neighbors.map((n) => ({ ...n.place, meters: Math.round(n.meters) }));
    } catch (err) {
      metrics.fallback.inc({ component: 'nearest-place-finder' });
      logger.warn({ err: (err as Error).message }, 'spatial index unavailable; using PostGIS');
      return this.nearbyFromPostgis(at, maxMeters, limit);
    }
  }

  nearbyFromPostgis(at: Point, maxMeters: number, limit: number): Promise<NearbyMerchant[]> {
    return this.db.query<NearbyMerchant>(
      `WITH q AS (SELECT ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography AS g)
       SELECT ${MERCHANT}, round(ST_Distance(geog, q.g, false))::int AS meters FROM catalogue.merchants, q
       WHERE status = 'active' AND ST_DWithin(geog, q.g, $3, false) ORDER BY ST_Distance(geog, q.g, false), id LIMIT $4`,
      [at.lat, at.lng, maxMeters, limit],
    );
  }

  async activeMerchants(): Promise<Merchant[]> {
    await this.refreshIndex();
    return [...this.index.values()];
  }

  private async refreshIndex(): Promise<void> {
    if (performance.now() - this.indexAt < MERCHANT_INDEX_TTL_MS && this.indexAt !== 0) return;
    await this.flight.run('merchants', async () => {
      const rows = await this.db.query<Merchant>(`SELECT ${MERCHANT} FROM catalogue.merchants WHERE status = 'active'`);
      this.index = GridIndex.from(rows);
      this.indexAt = performance.now();
    });
  }

  // Products ------------------------------------------------------------------------------------

  categories(): Promise<{ name: string; products: number }[]> {
    return this.db.query('SELECT category AS name, count(*)::int AS products FROM catalogue.products GROUP BY category ORDER BY category');
  }

  products(ids: readonly string[]): Promise<Product[]> {
    return this.db.query<Product>(`SELECT ${PRODUCT} FROM catalogue.products p WHERE p.id = ANY($1::uuid[])`, [ids]);
  }

  /**
   * Product ids matching a query, best first. Every word must match by prefix; `refs` (SearchSmart's
   * ranking) reorders matches but never adds a product that does not match. If no product has every
   * word, trigram similarity on the name tolerates typos.
   */
  async search(query: string, category: string | null, refs: readonly number[], limit: number): Promise<string[]> {
    const words =
      query
        .normalize('NFKC')
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu)
        ?.slice(0, 8) ?? [];
    if (words.length === 0) {
      if (query !== '') return [];
      const rows = await this.db.query<{ id: string }>(
        `SELECT id FROM catalogue.products WHERE $1::text IS NULL OR category = $1 ORDER BY ${category === null ? 'md5(id::text)' : 'name, id'} LIMIT $2`,
        [category, limit],
      );
      return rows.map((r) => r.id);
    }
    const tsquery = words.map((w) => `${w}:*`).join(' & ');
    const exact = await this.db.query<{ id: string }>(
      `SELECT p.id FROM catalogue.products p WHERE p.search @@ to_tsquery('simple', $1) AND ($2::text IS NULL OR p.category = $2)
       ORDER BY array_position($3::int[], p.search_ref) NULLS LAST, ts_rank(p.search, to_tsquery('simple', $1)) DESC, p.name, p.id LIMIT $4`,
      [tsquery, category, refs, limit],
    );
    if (exact.length > 0) return exact.map((r) => r.id);
    const fuzzy = await this.db.query<{ id: string }>(
      `SELECT p.id FROM catalogue.products p WHERE $1 <% lower(p.name) AND ($2::text IS NULL OR p.category = $2)
       ORDER BY word_similarity($1, lower(p.name)) DESC, p.name, p.id LIMIT $3`,
      [words.join(' '), category, limit],
    );
    return fuzzy.map((r) => r.id);
  }

  /** Name completions, used when SearchSmart is unavailable. */
  async suggest(prefix: string, limit: number): Promise<{ text: string; category: string }[]> {
    const pattern = prefix.toLowerCase().replace(/[\\%_]/g, '\\$&');
    return this.db.query(
      `SELECT name AS text, category FROM catalogue.products WHERE lower(name) LIKE $1 OR lower(name) LIKE $2
       ORDER BY lower(name) LIKE $1 DESC, length(name), name LIMIT $3`,
      [`${pattern}%`, `% ${pattern}%`, limit],
    );
  }

  /** Purchasable offers for many products in one query (no N+1). */
  offers(productIds: readonly string[], merchantIds: readonly string[]): Promise<Offer[]> {
    if (productIds.length === 0 || merchantIds.length === 0) return Promise.resolve([]);
    return this.db.query<Offer>(
      `SELECT id, product_id AS "productId", merchant_id AS "merchantId", price_paise AS "pricePaise", stock FROM catalogue.offers
       WHERE active AND stock > 0 AND product_id = ANY($1::uuid[]) AND merchant_id = ANY($2::uuid[])`,
      [productIds, merchantIds],
    );
  }

  merchantOffers(merchantId: string, q: string, page: number) {
    return this.db.query(
      `SELECT o.id, p.id AS "productId", p.name, p.brand, p.category, o.price_paise AS "pricePaise", o.stock, o.active, count(*) OVER ()::int AS total
       FROM catalogue.offers o JOIN catalogue.products p ON p.id = o.product_id
       WHERE o.merchant_id = $1 AND ($2 = '' OR position(lower($2) IN lower(p.name)) > 0) ORDER BY p.name, o.id LIMIT 25 OFFSET $3`,
      [merchantId, q, (page - 1) * 25],
    );
  }

  async offerForMerchant(merchantId: string, offerId: string) {
    const [o] = await this.db.query<{ productId: string; productName: string; category: string }>(
      `SELECT p.id AS "productId", p.name AS "productName", p.category FROM catalogue.offers o JOIN catalogue.products p ON p.id = o.product_id WHERE o.id = $1 AND o.merchant_id = $2`,
      [offerId, merchantId],
    );
    if (!o) throw notFound('Listing');
    return o;
  }

  async updateOffer(merchantId: string, offerId: string, patch: { pricePaise?: number | undefined; stock?: number | undefined; active?: boolean | undefined }) {
    return this.db.transaction(async (tx) => {
      const r = await tx.query(
        `UPDATE catalogue.offers SET price_paise = coalesce($3, price_paise), stock = coalesce($4, stock), active = coalesce($5, active), updated_at = now()
         WHERE id = $1 AND merchant_id = $2 RETURNING id, price_paise AS "pricePaise", stock, active`,
        [offerId, merchantId, patch.pricePaise ?? null, patch.stock ?? null, patch.active ?? null],
      );
      if (!r.rows[0]) throw notFound('Listing');
      await publish(tx, 'catalogue.changed.v1', { merchantId, productsCreated: 0, offersChanged: 1 });
      return r.rows[0];
    });
  }

  // Ingestion -----------------------------------------------------------------------------------

  /**
   * Idempotent bulk ingestion. The Bloom screen decides only which fingerprints are worth looking up;
   * the unique constraint decides what is a duplicate, so a stale or wrong screen cannot corrupt data.
   */
  async ingest(merchant: Merchant, items: readonly IngestItem[], idempotencyKey: string): Promise<IngestResult> {
    if (merchant.status === 'suspended') throw forbidden('This store is suspended');
    const requestHash = createHash('sha256').update(JSON.stringify(items)).digest('hex');
    const byPrint = new Map<string, IngestItem>();
    for (const item of items) {
      const print = productFingerprint(item.brand, item.name, item.category);
      if (print.split('|').some((part) => part === '')) throw invalid(`"${item.name}" needs letters or digits in its name, brand and category`);
      byPrint.set(print, item);
    }

    const t = performance.now();
    const prints = [...byPrint.keys()].sort(); // a fixed lock order avoids deadlocks between merchants
    const maybe = prints.filter((p) => this.screen.mightContain(p));
    const screenMs = performance.now() - t;
    const seen = new Set(maybe);
    const fresh = prints.filter((p) => !seen.has(p));

    const result = await this.db.transaction(async (tx) => {
      const claim = await tx.query(
        `INSERT INTO catalogue.ingestions (merchant_id, idempotency_key, request_hash, result) VALUES ($1, $2, $3, '{}') ON CONFLICT DO NOTHING`,
        [merchant.id, idempotencyKey, requestHash],
      );
      if (claim.rowCount === 0) {
        const { rows } = await tx.query<{ request_hash: string; result: IngestResult }>(
          'SELECT request_hash, result FROM catalogue.ingestions WHERE merchant_id = $1 AND idempotency_key = $2',
          [merchant.id, idempotencyKey],
        );
        if (rows[0]!.request_hash !== requestHash) throw conflict('idempotency_mismatch', 'This Idempotency-Key was used for a different request');
        return rows[0]!.result;
      }

      const ids = new Map<string, string>();
      const lookup = async (keys: string[]) => {
        if (keys.length === 0) return;
        const { rows } = await tx.query<{ id: string; fingerprint: string }>('SELECT id, fingerprint FROM catalogue.products WHERE fingerprint = ANY($1)', [
          keys,
        ]);
        for (const r of rows) ids.set(r.fingerprint, r.id);
      };
      await lookup(maybe);
      const falsePositives = maybe.length - ids.size;

      const missing = prints.filter((p) => !ids.has(p));
      const field = (f: 'name' | 'brand' | 'category') => missing.map((p) => byPrint.get(p)![f]);
      const created = await tx.query<{ id: string; fingerprint: string }>(
        `INSERT INTO catalogue.products (fingerprint, name, brand, category) SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[])
         ON CONFLICT (fingerprint) DO NOTHING RETURNING id, fingerprint`,
        [missing, field('name'), field('brand'), field('category')],
      );
      for (const r of created.rows) ids.set(r.fingerprint, r.id);
      await lookup(missing.filter((p) => !ids.has(p))); // created concurrently by another merchant

      const offers = await tx.query<{ inserted: boolean }>(
        `INSERT INTO catalogue.offers (merchant_id, product_id, price_paise, stock) SELECT $1, * FROM unnest($2::uuid[], $3::int[], $4::int[])
         ON CONFLICT (merchant_id, product_id) DO UPDATE SET price_paise = excluded.price_paise, stock = excluded.stock, active = true, updated_at = now()
         RETURNING (xmax = 0) AS inserted`,
        [merchant.id, prints.map((p) => ids.get(p)), prints.map((p) => byPrint.get(p)!.pricePaise), prints.map((p) => byPrint.get(p)!.stock)],
      );
      const offersCreated = offers.rows.filter((r) => r.inserted).length;
      const out: IngestResult = {
        received: items.length,
        productsCreated: created.rows.length,
        offersCreated,
        offersUpdated: offers.rows.length - offersCreated,
        repeatedInRequest: items.length - prints.length,
        screening: { definitelyNew: fresh.length, sentToDatabase: maybe.length, falsePositives },
      };
      await tx.query('UPDATE catalogue.ingestions SET result = $3 WHERE merchant_id = $1 AND idempotency_key = $2', [merchant.id, idempotencyKey, out]);
      await publish(tx, 'catalogue.changed.v1', { merchantId: merchant.id, productsCreated: out.productsCreated, offersChanged: offers.rows.length });
      return out;
    });

    for (const p of prints) this.screen.add(p);
    diagnostics.record('DupCheck', {
      algorithm: 'scalable-bloom',
      ms: screenMs,
      workload: prints.length,
      detail: { filterKeys: this.screen.size, filterBytes: this.screen.memoryBytes, ...result.screening },
    });
    return result;
  }

  screenStats() {
    return { keys: this.screen.size, bytes: this.screen.memoryBytes, layers: this.screen.layerCount, targetFalsePositiveRate: this.screen.falsePositiveRate };
  }

  // Order support: runs in the caller's transaction -----------------------------------------------

  /** Decrements stock if every line can be fulfilled; otherwise throws, and the transaction rolls back. */
  async reserve(tx: Tx, merchantId: string, items: readonly { offerId: string; quantity: number }[]): Promise<{ merchant: Merchant; lines: OrderLine[] }> {
    const m = await tx.query<Merchant>(`SELECT ${MERCHANT} FROM catalogue.merchants WHERE id = $1 AND status = 'active' FOR SHARE`, [merchantId]);
    if (!m.rows[0]) throw conflict('store_unavailable', 'This store is not accepting orders');
    const sorted = [...items].sort((a, b) => (a.offerId < b.offerId ? -1 : 1));
    const { rows } = await tx.query<{ id: string; product_id: string; name: string; price_paise: number; stock: number }>(
      `SELECT o.id, o.product_id, p.name, o.price_paise, o.stock FROM catalogue.offers o JOIN catalogue.products p ON p.id = o.product_id
       WHERE o.id = ANY($1::uuid[]) AND o.merchant_id = $2 AND o.active ORDER BY o.id FOR UPDATE OF o`,
      [sorted.map((i) => i.offerId), merchantId],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const problems = sorted.flatMap((i) => {
      const o = byId.get(i.offerId);
      if (!o) return [{ offerId: i.offerId, reason: 'unavailable', available: 0 }];
      return o.stock < i.quantity ? [{ offerId: i.offerId, name: o.name, reason: 'insufficient_stock', available: o.stock }] : [];
    });
    if (problems.length > 0) throw conflict('items_unavailable', 'Some items are no longer available in that quantity', problems);
    await this.adjustStock(
      tx,
      sorted.map((i) => ({ offerId: i.offerId, delta: -i.quantity })),
    );
    return {
      merchant: m.rows[0],
      lines: sorted.map((i) => {
        const o = byId.get(i.offerId)!;
        return { offerId: o.id, productId: o.product_id, name: o.name, unitPricePaise: o.price_paise, quantity: i.quantity };
      }),
    };
  }

  async adjustStock(tx: Tx, changes: readonly { offerId: string; delta: number }[]): Promise<void> {
    await tx.query(
      `UPDATE catalogue.offers o SET stock = o.stock + c.delta, updated_at = now() FROM unnest($1::uuid[], $2::int[]) AS c(id, delta) WHERE o.id = c.id`,
      [changes.map((c) => c.offerId), changes.map((c) => c.delta)],
    );
  }

  async merchantById(tx: Tx, id: string): Promise<Merchant> {
    const { rows } = await tx.query<Merchant>(`SELECT ${MERCHANT} FROM catalogue.merchants WHERE id = $1`, [id]);
    if (!rows[0]) throw notFound('Store');
    return rows[0];
  }
}

export { haversineMeters };
export type { Point };
