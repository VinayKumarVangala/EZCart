// Exports the products SearchSmart indexes, using only its public API, so that EZ Cart's catalogue
// can reference the same product ids. Re-run after changing SearchSmart's dataset seed or size.
import { writeFileSync } from 'node:fs';

const base = process.env.SEARCHSMART_URL ?? 'http://127.0.0.1:8090';
const get = async (path) => {
  const r = await fetch(base + path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
};
const pool = async (items, size, fn) => {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (queue.length) await fn(queue.shift());
    }),
  );
};

const summary = await get('/api/v1/catalog/summary');
const first = await get('/api/v1/catalog/search-terms?page=0&size=100');
const terms = [];
await pool(
  Array.from({ length: first.totalPages }, (_, i) => i),
  8,
  async (page) => {
    terms.push(...(await get(`/api/v1/catalog/search-terms?page=${page}&size=100`)).items);
  },
);
// The linear engine returns full product details and does not touch profiles or trending data.
const wanted = new Map();
for (const t of terms) if (t.productId > 0) wanted.set(t.productId, [...(wanted.get(t.productId) ?? []), t.normalizedText]);
const products = new Map();
await pool([...wanted], 6, async ([id, texts]) => {
  for (const text of texts.sort((a, b) => b.length - a.length)) {
    if (products.has(id)) return;
    const r = await get(`/api/v1/search/linear?limit=20&q=${encodeURIComponent(text)}`);
    for (const c of r.suggestions)
      if (c.productId > 0) products.set(c.productId, { ref: c.productId, name: c.productName, brand: c.brand, category: c.category, priceInr: c.priceInr });
  }
});
const list = [...products.values()].sort((a, b) => a.ref - b.ref);
if (list.length !== summary.productCount) console.warn(`warning: exported ${list.length} of ${summary.productCount} products`);
writeFileSync(
  'infrastructure/database/seed/searchsmart-catalogue.json',
  `{"datasetSeed":${summary.seed},"uniqueTermCount":${summary.uniqueTermCount},"products":[\n${list.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`,
);
console.log(`exported ${list.length} products across ${new Set(list.map((p) => p.category)).size} categories`);
