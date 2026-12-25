import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import amqp from 'amqplib';
import { HYD, eventually, startStack } from './harness.mjs';

// Redis and SearchSmart point at closed ports, and the worker starts only later.
let s, admin, shop, customer;
before(async () => {
  s = await startStack('resilience', { redisDb: 3, worker: false, env: { REDIS_URL: 'redis://127.0.0.1:1', SEARCHSMART_URL: 'http://127.0.0.1:1' } });
  admin = await s.signUp('admin');
  shop = await s.openStore(admin, [{ name: 'Sturdy Torch', brand: 'Acme', category: 'Tools', pricePaise: 1000, stock: 50 }]);
  customer = await s.signUp('customer');
});
after(() => s?.stop());
const place = () =>
  customer.post(
    '/v1/orders',
    { merchantId: shop.store.id, items: [{ offerId: shop.offers[0].id, quantity: 1 }], address: 'x', ...HYD, expectedTotalPaise: 1000 },
    s.key(),
  );
let orderId;

test('search and suggestions work without SearchSmart or Redis', async () => {
  const r = await s.client().get(`/v1/search?q=sturdy&lat=${HYD.lat}&lng=${HYD.lng}`);
  assert.deepEqual([r.status, r.body.engine, r.body.items.length], [200, 'database', 1]);
  const typo = await s.client().get(`/v1/search?q=sturdi&lat=${HYD.lat}&lng=${HYD.lng}`);
  assert.equal(typo.body.items.length, 1, 'trigram fallback tolerates a misspelling');
  assert.equal((await s.client().get('/v1/suggest?q=stu')).body.suggestions[0].text, 'Sturdy Torch');
});

test('rate limits still hold, per process, without Redis', async () => {
  const c = s.client();
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await c.post('/v1/auth/login', { email: 'n@ezcart.test', password: 'x' })).status);
  assert.equal(codes.filter((x) => x === 429).length, 2);
});

test('orders are accepted while no worker or broker is attached, and events wait in the outbox', async () => {
  const r = await place();
  assert.equal(r.status, 201);
  orderId = r.body.id;
  assert.ok((await s.db.query("SELECT 1 FROM platform.outbox WHERE published_at IS NULL AND type = 'order.placed.v1'")).length > 0);
});

test('fallbacks are visible in metrics', async () => {
  const text = await (await fetch(s.metricsUrl)).text();
  assert.match(text, /fallback_total\{component="searchsmart"\} [1-9]/);
  assert.match(text, /fallback_total\{component="rate-limiter"\} [1-9]/);
});

test('a worker that starts later delivers the backlog', async () => {
  s.startWorker();
  await eventually(async () => (await s.db.query('SELECT 1 FROM delivery.deliveries WHERE order_id = $1', [orderId])).length === 1, 'backlog');
  await eventually(async () => (await s.db.query('SELECT count(*)::int AS n FROM platform.outbox WHERE published_at IS NULL'))[0].n === 0, 'empty outbox');
});

test('redelivered and out-of-order events have no extra effect; poison messages are dead-lettered', async () => {
  const conn = await amqp.connect(process.env.RABBITMQ_URL);
  const ch = await conn.createChannel();
  const exchange = `${s.namespace}.events`;
  const send = (type, payload, id = randomUUID()) =>
    ch.publish(exchange, type, Buffer.from(JSON.stringify({ id, type, occurredAt: new Date().toISOString(), correlationId: null, payload })));
  const snapshot = (id) => ({
    orderId: id,
    orderNumber: 1,
    customerId: randomUUID(),
    merchantId: randomUUID(),
    pickup: { name: 'P', ...HYD },
    drop: { address: 'D', ...HYD },
  });

  const cancelledFirst = randomUUID();
  send('order.cancelled.v1', snapshot(cancelledFirst));
  await eventually(async () => (await s.db.query('SELECT 1 FROM delivery.deliveries WHERE order_id = $1', [cancelledFirst])).length === 1, 'cancel');
  const dup = randomUUID();
  for (let i = 0; i < 3; i++) send('order.placed.v1', snapshot(cancelledFirst), dup);
  await eventually(async () => (await s.db.query('SELECT 1 FROM platform.processed_events WHERE event_id = $1', [dup])).length === 1, 'placed');
  assert.deepEqual(await s.db.query('SELECT status FROM delivery.deliveries WHERE order_id = $1', [cancelledFirst]), [{ status: 'cancelled' }]);

  ch.publish(exchange, 'order.placed.v1', Buffer.from('not json'));
  send('order.placed.v1', { orderId: 'nope' });
  const dead = `${s.namespace}.delivery.orders.dead`;
  await eventually(async () => (await ch.checkQueue(dead)).messageCount === 2, 'dead letters');
  const ok = randomUUID();
  send('order.placed.v1', snapshot(ok));
  await eventually(async () => (await s.db.query('SELECT 1 FROM delivery.deliveries WHERE order_id = $1', [ok])).length === 1, 'processing after poison');
  await conn.close();
});
