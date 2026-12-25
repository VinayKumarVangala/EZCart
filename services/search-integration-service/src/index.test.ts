import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CatalogueService, Product } from '@ezcart/catalogue-service';
import type { SearchHints, SearchSmartAdapter } from '@ezcart/search-smart-adapter';
import type { JsonCache } from '@ezcart/shared';
import { DiscoveryService, bestOffers } from './index.js';

const store = { id: 's1', name: 'Store', area: 'A', lat: 0, lng: 0, status: 'active' as const, meters: 100 };
const product = (id: string): Product => ({ id, name: `Product ${id}`, brand: 'B', category: 'C', searchRef: 1 });
const offer = (productId: string, merchantId = 's1', pricePaise = 100) => ({ id: `o-${productId}`, productId, merchantId, pricePaise, stock: 3 });

function build(over: { hints?: SearchHints | null; placements?: () => Promise<never[]>; matches?: Record<string, string[]>; stocked?: string[] } = {}) {
  const catalogue = {
    nearby: async () => [store],
    search: async (q: string) => over.matches?.[q] ?? [],
    offers: async (ids: string[]) => ids.filter((id) => (over.stocked ?? ids).includes(id)).map((id) => offer(id)),
    products: async (ids: string[]) => ids.map(product),
  } as unknown as CatalogueService;
  const smart = { search: async () => over.hints ?? null } as unknown as SearchSmartAdapter;
  const cache = { get: async () => undefined, set: async () => {} } as unknown as JsonCache;
  return new DiscoveryService(catalogue, { placements: over.placements ?? (async () => []) }, smart, cache, { current: async () => '1', bump: async () => {} });
}
const query = { q: 'tea', lat: 0, lng: 0, page: 1, pageSize: 10 };

test('organic results survive a promotions failure', async () => {
  const r = await build({
    matches: { tea: ['a', 'b'] },
    placements: async () => {
      throw new Error('down');
    },
  }).search(query, null);
  assert.deepEqual(
    r.items.map((i) => i.id),
    ['a', 'b'],
  );
  assert.deepEqual(r.sponsored, []);
});

test('falls back to the database without SearchSmart', async () => {
  const r = await build({ matches: { tea: ['a'] }, hints: null }).search(query, null);
  assert.equal(r.engine, 'database');
  assert.equal(r.items.length, 1);
});

test('uses the corrected query only when it finds something', async () => {
  const hints: SearchHints = { query: 'tea', corrected: true, suggestions: [], productRefs: [] };
  const good = await build({ hints, matches: { tea: ['a'], tae: [] } }).search({ ...query, q: 'tae' }, null);
  assert.deepEqual([good.correctedTo, good.items.length], ['tea', 1]);
  const none = await build({ hints: { ...hints, query: 'zzz' }, matches: { tae: ['x'] } }).search({ ...query, q: 'tae' }, null);
  assert.deepEqual([none.correctedTo, none.items.length], [null, 1]);
});

test('buyable products come first without losing relevance order, across pages', async () => {
  const d = build({ matches: { tea: ['a', 'b', 'c', 'd'] }, stocked: ['b', 'd'] });
  const p1 = await d.search({ ...query, pageSize: 3 }, null);
  const p2 = await d.search({ ...query, pageSize: 3, page: 2 }, null);
  assert.deepEqual(
    [...p1.items, ...p2.items].map((i) => i.id),
    ['b', 'd', 'a', 'c'],
  );
  assert.equal(p1.items[2]!.offer, null);
});

test('best offer prefers the nearest store, then the lower price', () => {
  const stores = new Map([
    ['near', { meters: 1 }],
    ['near2', { meters: 1 }],
    ['far', { meters: 9 }],
  ]);
  const best = bestOffers([offer('p', 'far', 10), offer('p', 'near', 50), offer('p', 'near2', 40)], stores);
  assert.equal(best.get('p')!.merchantId, 'near2');
});
