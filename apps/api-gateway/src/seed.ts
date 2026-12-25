/**
 * Loads demo data: SearchSmart's synthetic catalogue, stores and partners around Hyderabad, and
 * campaigns. Accounts use the reserved .test domain and share DEMO_PASSWORD. Safe to run again.
 */
import { readFile } from 'node:fs/promises';
import { mulberry32 } from '@ezcart/cache-policy-analyzer';
import { productFingerprint } from '@ezcart/dup-check';
import type { Role } from '@ezcart/contracts';
import { createContainer } from './container.js';

const password = process.env['DEMO_PASSWORD'];
if (!password) throw new Error('DEMO_PASSWORD is not set. Run "npm run setup".');
if (process.env['NODE_ENV'] === 'production') {
  // One password opens every demo account, including the administrator, so production must ask for it.
  if (process.env['SEED_DEMO_DATA'] !== 'true') throw new Error('Refusing to seed demo accounts in production unless SEED_DEMO_DATA=true.');
  if (password.length < 20) throw new Error('DEMO_PASSWORD must have at least 20 characters in production.');
}

const c = createContainer('worker');
const r = mulberry32(42);
const between = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
const AREAS: [string, number, number][] = [
  ['Banjara Hills', 17.4156, 78.4347],
  ['Jubilee Hills', 17.4326, 78.4071],
  ['Madhapur', 17.4483, 78.3915],
  ['Gachibowli', 17.4401, 78.3489],
  ['Kondapur', 17.4698, 78.3578],
  ['Kukatpally', 17.4948, 78.3996],
  ['Ameerpet', 17.4375, 78.4483],
  ['Begumpet', 17.4447, 78.4664],
  ['Secunderabad', 17.4399, 78.4983],
  ['Himayatnagar', 17.4015, 78.4852],
  ['Abids', 17.3898, 78.4768],
  ['Charminar', 17.3616, 78.4747],
  ['Mehdipatnam', 17.3949, 78.44],
  ['Tarnaka', 17.4284, 78.5385],
  ['Dilsukhnagar', 17.3688, 78.5247],
  ['LB Nagar', 17.3457, 78.5522],
];
const STORE_NAMES = [
  'Deccan Bazaar',
  'Pearl City Stores',
  'Musi Mart',
  'Golconda Traders',
  'Nizam General',
  'Saffron Lane',
  'Lakeview Supplies',
  'Metro Corner',
  'Cyber Mart',
  'Old City Emporium',
  'Green Basket',
  'Rock Garden Retail',
];

try {
  if ((await c.db.query('SELECT 1 FROM identity.users LIMIT 1')).length > 0) {
    console.log('Data already present; nothing to do.');
  } else {
    const user = (email: string, name: string, role: Role) => c.identity.register({ email, name, role, password });
    const admin = await user('admin@ezcart.test', 'Platform Admin', 'admin');
    await user('customer@ezcart.test', 'Asha Rao', 'customer');

    const data = JSON.parse(await readFile(new URL('../../../infrastructure/database/seed/searchsmart-catalogue.json', import.meta.url), 'utf8')) as {
      products: { ref: number; name: string; brand: string; category: string; priceInr: number }[];
    };
    const col = <T>(f: (p: (typeof data.products)[number]) => T) => data.products.map(f);
    const inserted = await c.db.query<{ id: string; search_ref: number }>(
      `INSERT INTO catalogue.products (fingerprint, name, brand, category, search_ref) SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[])
       ON CONFLICT DO NOTHING RETURNING id, search_ref`,
      [col((p) => productFingerprint(p.brand, p.name, p.category)), col((p) => p.name), col((p) => p.brand), col((p) => p.category), col((p) => p.ref)],
    );
    const byRef = new Map(inserted.map((p) => [p.search_ref, p.id]));
    const products = data.products.filter((p) => byRef.has(p.ref));

    const stores: string[] = [];
    for (let i = 0; i < 24; i++) {
      const [area, lat, lng] = AREAS[i % AREAS.length]!;
      const owner = await user(`merchant${i + 1}@ezcart.test`, `Store Owner ${i + 1}`, 'merchant');
      const name = i < STORE_NAMES.length ? STORE_NAMES[i]! : `${STORE_NAMES[i % STORE_NAMES.length]} ${area}`;
      const m = await c.catalogue.saveMerchant(owner.id, { name, area, lat: lat + (r() - 0.5) * 0.012, lng: lng + (r() - 0.5) * 0.012 });
      if (i < 23) await c.catalogue.reviewMerchant(admin.id, m.id, 'active'); // the last one awaits approval
      stores.push(m.id);
    }
    const offers: [string, string, number, number][] = [];
    for (const p of products) {
      const sellers = new Set(Array.from({ length: between(2, 5) }, () => stores[between(0, 23)]!));
      for (const s of sellers)
        offers.push([s, byRef.get(p.ref)!, Math.max(100, Math.round((p.priceInr * (0.92 + r() * 0.16)) / 1) * 100), r() < 0.06 ? 0 : between(3, 60)]);
    }
    await c.db.query(
      'INSERT INTO catalogue.offers (merchant_id, product_id, price_paise, stock) SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::int[], $4::int[])',
      [offers.map((o) => o[0]), offers.map((o) => o[1]), offers.map((o) => o[2]), offers.map((o) => o[3])],
    );

    for (let i = 0; i < 14; i++) {
      const partner = await user(`partner${i + 1}@ezcart.test`, `Rider ${i + 1}`, 'partner');
      const [, lat, lng] = AREAS[(i * 3) % AREAS.length]!;
      // Partner 1 starts offline so that the sign-in flow can be tried by hand.
      await c.delivery.setPartner(partner, { available: i > 0, lat: lat + (r() - 0.5) * 0.02, lng: lng + (r() - 0.5) * 0.02 });
    }

    const names = new Map((await c.catalogue.listMerchants()).map((m) => [m.id, m.name]));
    const info = new Map(products.map((p) => [byRef.get(p.ref)!, p]));
    for (let i = 0; i < 40; i++) {
      const [store, product, price] = offers[between(0, offers.length - 1)]!;
      const p = info.get(product)!;
      const cost = between(300, 4000) * 100;
      const campaign = await c.promotions.create(
        { id: store, name: names.get(store)! },
        { productId: product, productName: p.name, category: p.category },
        { costPaise: cost, budgetPaise: cost * between(5, 30), expectedValuePaise: Math.round(cost * (1.2 + r() * 3) + price * 0.02), days: 60 },
      );
      if (i < 36) await c.promotions.review(admin.id, campaign.id, 'active');
    }
    const a = await c.promotions.allocate(admin.id, { budgetPaise: 2_500_000, slots: 12 }, 'seed-allocation-0001');
    await c.db.query('ANALYZE');
    console.log(
      `Seeded ${products.length} products, ${offers.length} offers, ${stores.length} stores, 14 partners, 40 campaigns (${a.campaigns.length} sponsored).`,
    );
    console.log('Sign in as admin@, customer@, merchant1@ or partner1@ezcart.test with DEMO_PASSWORD from .env.');
  }
} finally {
  c.redis.disconnect();
  await c.db.close();
}
