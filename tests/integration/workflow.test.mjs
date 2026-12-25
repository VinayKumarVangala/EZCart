import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { HYD, eventually, startStack } from './harness.mjs';

let s, admin;
before(async () => {
  s = await startStack('workflow', { redisDb: 1 });
  admin = await s.signUp('admin');
});
after(() => s?.stop());

const item = (name, stock = 10, pricePaise = 5000) => ({ name, brand: 'Acme', category: 'Groceries', pricePaise, stock });
const order = (store, offer, quantity, price = 5000) => ({
  merchantId: store.id,
  items: [{ offerId: offer.id, quantity }],
  address: '12 Test Road',
  ...HYD,
  expectedTotalPaise: price * quantity,
});
const stock = async (offer) => (await s.db.query('SELECT stock FROM catalogue.offers WHERE id = $1', [offer.id]))[0].stock;

test('order travels from placement to delivery through events', async () => {
  const { m, store, offers } = await s.openStore(admin, [item('Quartz Widget')]);
  const partner = await s.signUp('partner');
  await partner.put('/v1/delivery/availability', { available: true, ...HYD });
  const customer = await s.signUp('customer');

  const found = await customer.get(`/v1/search?q=quartz&lat=${HYD.lat}&lng=${HYD.lng}`);
  assert.equal(found.body.items[0].name, 'Quartz Widget');
  assert.equal(found.body.items[0].offer.id, offers[0].id);

  const placed = await customer.post('/v1/orders', order(store, offers[0], 2), s.key());
  assert.equal(placed.status, 201);
  assert.equal(await stock(offers[0]), 8);
  const id = placed.body.id;
  const delivery = await eventually(async () => (await partner.get('/v1/delivery')).body.deliveries[0], 'assignment');
  assert.equal(delivery.status, 'assigned');

  assert.equal((await partner.post(`/v1/delivery/${delivery.id}/status`, { status: 'picked_up' })).body.error.code, 'not_ready');
  assert.equal((await partner.post(`/v1/delivery/${delivery.id}/status`, { status: 'delivered' })).body.error.code, 'invalid_transition');
  assert.equal((await m.post(`/v1/merchant/orders/${id}/decision`, { action: 'accept' })).status, 200);
  await eventually(async () => (await partner.post(`/v1/delivery/${delivery.id}/status`, { status: 'picked_up' })).status === 200, 'pickup');
  assert.equal((await partner.post(`/v1/delivery/${delivery.id}/status`, { status: 'delivered' })).status, 200);
  const done = await eventually(async () => {
    const o = (await customer.get(`/v1/orders/${id}`)).body;
    return o.status === 'delivered' && o;
  }, 'delivered');
  const seen = done.history.map((h) => h.status);
  for (const st of ['placed', 'assigned', 'accepted', 'picked_up', 'delivered']) assert.equal(seen.filter((x) => x === st).length, 1, `${st} in ${seen}`);
  assert.equal((await partner.get('/v1/delivery')).body.partner.activeDeliveryId, null);
  await partner.put('/v1/delivery/availability', { available: false, ...HYD });
});

test('concurrent orders never oversell', async () => {
  const { store, offers } = await s.openStore(admin, [item('Scarce Lamp', 5)]);
  const buyers = await Promise.all(Array.from({ length: 12 }, () => s.signUp('customer')));
  const r = await Promise.all(buyers.map((b) => b.post('/v1/orders', order(store, offers[0], 1), s.key())));
  assert.equal(r.filter((x) => x.status === 201).length, 5);
  assert.ok(r.filter((x) => x.status !== 201).every((x) => x.body.error.code === 'items_unavailable'));
  assert.equal(await stock(offers[0]), 0);
});

test('a retried order is created once, even when retries race', async () => {
  const { store, offers } = await s.openStore(admin, [item('Retry Kettle')]);
  const c = await s.signUp('customer');
  const k = s.key();
  const r = await Promise.all(Array.from({ length: 6 }, () => c.post('/v1/orders', order(store, offers[0], 1), k)));
  assert.ok(
    r.every((x) => x.status === 200 || x.status === 201),
    JSON.stringify(r.map((x) => x.body)),
  );
  assert.equal(new Set(r.map((x) => x.body.id)).size, 1);
  assert.equal(await stock(offers[0]), 9);
  assert.equal((await c.post('/v1/orders', order(store, offers[0], 2), k)).body.error.code, 'idempotency_mismatch');
});

test('a stale price is refused and nothing is reserved', async () => {
  const { m, store, offers } = await s.openStore(admin, [item('Volatile Rice')]);
  const c = await s.signUp('customer');
  await m.patch(`/v1/merchant/offers/${offers[0].id}`, { pricePaise: 6000 });
  const r = await c.post('/v1/orders', order(store, offers[0], 1), s.key());
  assert.deepEqual([r.status, r.body.error.code, r.body.error.details.totalPaise], [409, 'price_changed', 6000]);
  assert.equal(await stock(offers[0]), 10);
});

test('cancelling restores stock once and frees the delivery', async () => {
  const { m, store, offers } = await s.openStore(admin, [item('Regret Vase')]);
  const c = await s.signUp('customer');
  const { id } = (await c.post('/v1/orders', order(store, offers[0], 3), s.key())).body;
  await Promise.all([c.post(`/v1/orders/${id}/cancel`), c.post(`/v1/orders/${id}/cancel`)]);
  assert.equal(await stock(offers[0]), 10);
  await eventually(
    async () => (await s.db.query('SELECT status FROM delivery.deliveries WHERE order_id = $1', [id]))[0]?.status === 'cancelled',
    'cancelled delivery',
  );
  assert.equal((await m.post(`/v1/merchant/orders/${id}/decision`, { action: 'accept' })).body.error.code, 'invalid_transition');
});

test('two waiting orders never share one partner', async () => {
  const far = { lat: 12.9, lng: 77.6 }; // separate city, so other tests' partners are out of range
  const { store, offers } = await s.openStore(admin, [item('Pair Chair')], far);
  const c = await s.signUp('customer');
  for (let i = 0; i < 2; i++) await c.post('/v1/orders', { ...order(store, offers[0], 1), ...far }, s.key());
  const partner = await s.signUp('partner');
  await partner.put('/v1/delivery/availability', { available: true, ...far });
  await eventually(async () => (await partner.get('/v1/delivery')).body.deliveries.length > 0, 'first assignment');
  await new Promise((r) => setTimeout(r, 3500)); // one more sweep must not add a second
  const rows = await s.db.query('SELECT status FROM delivery.deliveries WHERE merchant_id = $1 ORDER BY status', [store.id]);
  assert.deepEqual(
    rows.map((r) => r.status),
    ['assigned', 'searching'],
  );
});

test('ingestion is idempotent and the database, not the filter, decides duplicates', async () => {
  const first = await s.openStore(admin, [item('Shared Soap'), item('SHARED  soap', 7), item('Unique Mop')]);
  assert.deepEqual([first.ingest.productsCreated, first.ingest.offersCreated, first.ingest.repeatedInRequest], [2, 2, 1]);
  const second = await s.openStore(admin, [item('shared-soap'), item('Another Mop')]);
  assert.deepEqual([second.ingest.productsCreated, second.ingest.offersCreated], [1, 2]);
  assert.ok(second.ingest.screening.sentToDatabase >= 1);
  assert.equal(second.offers.find((o) => /soap/i.test(o.name)).productId, first.offers.find((o) => /soap/i.test(o.name)).productId);

  const k = s.key();
  const [a, b] = await Promise.all([0, 1].map(() => first.m.post('/v1/merchant/catalogue', { items: [item('Replay Bowl')] }, k)));
  assert.deepEqual(a.body, b.body);
  assert.equal((await first.m.post('/v1/merchant/catalogue', { items: [item('Other Bowl')] }, k)).body.error.code, 'idempotency_mismatch');
});

test('a product another process created is still caught by the unique constraint', async () => {
  const { m } = await s.openStore(admin, [item('Seed Item')]);
  await s.db.query(
    "INSERT INTO catalogue.products (fingerprint, name, brand, category) VALUES ('acme|ghost item|groceries', 'Ghost Item', 'Acme', 'Groceries')",
  );
  const r = await m.post('/v1/merchant/catalogue', { items: [item('Ghost Item')] }, s.key());
  assert.equal(r.body.screening.definitelyNew, 1, 'the filter has not seen it');
  assert.equal(r.body.productsCreated, 0);
  assert.equal(r.body.offersCreated, 1);
});

test('allocation charges once per key and never exceeds a campaign budget', async () => {
  const a = await s.openStore(admin, [item('Promo Tea')]);
  const b = await s.openStore(admin, [item('Promo Coffee')]);
  for (const [st, cost, value] of [
    [a, 600, 1300],
    [a, 500, 1000],
    [b, 500, 1000],
  ]) {
    const c = await st.m.post('/v1/merchant/campaigns', {
      offerId: st.offers[0].id,
      costPaise: cost,
      budgetPaise: cost * 2,
      expectedValuePaise: value,
      days: 5,
    });
    assert.equal(c.status, 201);
    await admin.post(`/v1/admin/campaigns/${c.body.id}/review`, { status: 'active' });
  }
  const k = s.key();
  const runs = await Promise.all(Array.from({ length: 4 }, () => admin.post('/v1/admin/allocations', { budgetPaise: 1000, slots: 5 }, k)));
  assert.equal(new Set(runs.map((r) => r.body.id)).size, 1);
  // Greedy would take the 600/1300 campaign; the optimum is one 500 campaign from each store.
  assert.deepEqual([runs[0].body.totalValuePaise, runs[0].body.optimal, runs[0].body.campaigns.length], [2000, true, 2]);
  assert.equal((await s.db.query('SELECT sum(spent_paise)::int AS n FROM promotion.campaigns'))[0].n, 1000);
  await Promise.all(Array.from({ length: 5 }, () => admin.post('/v1/admin/allocations', { budgetPaise: 100000, slots: 5 }, s.key())));
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM promotion.campaigns WHERE spent_paise > budget_paise'))[0].n, 0);
  const last = await admin.post('/v1/admin/allocations', { budgetPaise: 100000, slots: 5 }, s.key());
  assert.equal(last.body.campaigns.length, 0, 'every budget is exhausted');
});
