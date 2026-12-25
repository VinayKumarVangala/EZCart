import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { HYD, PASSWORD, startStack } from './harness.mjs';

let s, admin, shop;
before(async () => {
  s = await startStack('security', { redisDb: 2, worker: false });
  admin = await s.signUp('admin');
  shop = await s.openStore(admin, [{ name: 'Safe Box', brand: 'Acme', category: 'Tools', pricePaise: 1000, stock: 50 }]);
});
after(() => s?.stop());
const order = () => ({ merchantId: shop.store.id, items: [{ offerId: shop.offers[0].id, quantity: 1 }], address: 'x', ...HYD, expectedTotalPaise: 1000 });

test('state changes need the CSRF header and a trusted origin', async () => {
  const c = await s.signUp('customer');
  assert.equal((await c.post('/v1/auth/logout', {}, { 'x-ezcart-csrf': '' })).body.error.code, 'csrf');
  assert.equal((await c.post('/v1/auth/logout', {}, { origin: 'https://evil.example' })).body.error.code, 'csrf');
  assert.equal((await c.post('/v1/auth/logout', {}, { origin: 'http://localhost:3000' })).status, 204);
});

test('every protected route enforces its role', async () => {
  const routes = {
    customer: ['/v1/orders'],
    merchant: ['/v1/merchant/store', '/v1/merchant/offers', '/v1/merchant/orders', '/v1/merchant/campaigns'],
    partner: ['/v1/delivery'],
    admin: ['/v1/admin/overview', '/v1/dev/diagnostics'],
  };
  const clients = { customer: await s.signUp('customer'), merchant: shop.m, partner: await s.signUp('partner'), admin };
  const anonymous = s.client();
  for (const [owner, paths] of Object.entries(routes))
    for (const path of paths) {
      assert.equal((await anonymous.get(path)).status, 401, `anonymous ${path}`);
      for (const [role, c] of Object.entries(clients)) assert.equal((await c.get(path)).status, role === owner ? 200 : 403, `${role} ${path}`);
    }
});

test('nobody can self-register as an administrator', async () => {
  const r = await s.client().post('/v1/auth/register', { email: 'x@ezcart.test', name: 'x', password: PASSWORD, role: 'admin' });
  assert.equal(r.status, 400);
});

test("another user's records are invisible, not merely forbidden", async () => {
  const [a, b] = [await s.signUp('customer'), await s.signUp('customer')];
  const { id } = (await a.post('/v1/orders', order(), s.key())).body;
  assert.equal((await b.get(`/v1/orders/${id}`)).status, 404);
  assert.equal((await b.post(`/v1/orders/${id}/cancel`)).status, 404);
  const rival = await s.openStore(admin, [{ name: 'Rival Box', brand: 'Acme', category: 'Tools', pricePaise: 1000, stock: 5 }]);
  assert.equal((await rival.m.post(`/v1/merchant/orders/${id}/decision`, { action: 'accept' })).status, 404);
  assert.equal((await rival.m.patch(`/v1/merchant/offers/${shop.offers[0].id}`, { stock: 0 })).status, 404);
  assert.equal(
    (await rival.m.post('/v1/merchant/campaigns', { offerId: shop.offers[0].id, costPaise: 1, budgetPaise: 1, expectedValuePaise: 1, days: 1 })).status,
    404,
  );
  const mixed = { ...order(), items: [{ offerId: rival.offers[0].id, quantity: 1 }] };
  assert.equal((await a.post('/v1/orders', mixed, s.key())).body.error.code, 'items_unavailable');
});

test('sessions are opaque, httpOnly, stored hashed and revoked on logout', async () => {
  const c = s.client();
  const email = `s-${Date.now()}@ezcart.test`;
  const r = await c.post('/v1/auth/register', { email, name: 'S', password: PASSWORD });
  assert.match(r.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(r.headers.get('set-cookie'), /SameSite=Lax/i);
  const stolen = c.cookie;
  const token = stolen.split('=')[1];
  assert.equal((await s.db.query('SELECT 1 FROM identity.sessions WHERE token_hash = $1', [Buffer.from(token)])).length, 0);
  const [{ password_hash }] = await s.db.query('SELECT password_hash FROM identity.users WHERE email = $1', [email]);
  assert.match(password_hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  await c.post('/v1/auth/logout');
  c.cookie = stolen;
  assert.equal((await c.get('/v1/auth/me')).body.user, null);
});

test('wrong password and unknown email look the same', async () => {
  const u = await s.signUp('customer');
  const a = await s.client().post('/v1/auth/login', { email: u.email, password: 'wrong-password' });
  const b = await s.client().post('/v1/auth/login', { email: 'nobody@ezcart.test', password: 'wrong-password' });
  assert.equal(a.status, 401);
  assert.deepEqual({ ...a.body.error, correlationId: 0 }, { ...b.body.error, correlationId: 0 });
});

test('login attempts are limited per address', async () => {
  const c = s.client();
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await c.post('/v1/auth/login', { email: 'nobody@ezcart.test', password: 'x' })).status);
  assert.deepEqual([...new Set(codes)], [401, 429]);
  assert.equal(codes.filter((x) => x === 401).length, 10);
  const r = await c.post('/v1/auth/login', { email: 'a@b.co', password: 'x' });
  assert.ok(Number(r.headers.get('retry-after')) >= 1);
});

test('a forged X-Forwarded-For entry does not buy a fresh allowance', async () => {
  const c = s.client();
  const codes = [];
  // The proxy appends the address it saw, so the attacker controls only the entries before it.
  for (let i = 0; i < 12; i++)
    codes.push((await c.post('/v1/auth/login', { email: 'nobody@ezcart.test', password: 'x' }, { 'x-forwarded-for': `10.0.0.${i}, 198.51.100.7` })).status);
  assert.equal(codes.filter((x) => x === 429).length, 2);
});

test('hostile input is data, never SQL or a crash', async () => {
  const c = s.client();
  for (const q of ["'; DROP TABLE catalogue.products; --", "' OR 1=1 --", '%_\\', '!!! & | :*', '\u0000', '<script>', 'नमस्ते', 'a'.repeat(80)]) {
    for (const path of ['search', 'suggest']) {
      const r = await c.get(`/v1/${path}?q=${encodeURIComponent(q)}&lat=17&lng=78`);
      assert.ok(r.status === 200 || r.status === 400, `${path} ${JSON.stringify(q)} -> ${r.status}`);
    }
  }
  assert.ok((await s.db.query('SELECT count(*)::int AS n FROM catalogue.products'))[0].n > 0);
  assert.equal((await c.get('/v1/products/not-a-uuid?lat=1&lng=1')).status, 400);
  assert.equal((await c.get('/v1/search?q=x&lat=999&lng=0')).status, 400);
  assert.equal((await admin.post('/v1/admin/allocations', { budgetPaise: 1, slots: 1, extra: true }, s.key())).status, 400);
});

test('oversized and malformed bodies are refused without detail leaks', async () => {
  const big = await shop.m.post('/v1/merchant/catalogue', { items: 'x'.repeat(300_000) }, s.key());
  assert.equal(big.status, 413);
  const r = await fetch(`${s.base}/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ezcart-csrf': '1' }, body: '{bad' });
  assert.equal(r.status, 400);
  assert.doesNotMatch(await r.text(), /node_modules|at /);
});

test('an unapproved or suspended store cannot sell', async () => {
  const m = await s.signUp('merchant');
  await m.put('/v1/merchant/store', { name: 'Pending', area: 'X', ...HYD });
  await m.post('/v1/merchant/catalogue', { items: [{ name: 'Hidden Gem', brand: 'Acme', category: 'Tools', pricePaise: 100, stock: 1 }] }, s.key());
  const r = await s.client().get(`/v1/search?q=hidden&lat=${HYD.lat}&lng=${HYD.lng}`);
  assert.equal(r.body.items[0].offer, null);
  const [o] = (await m.get('/v1/merchant/offers')).body.offers;
  const { store } = (await m.get('/v1/merchant/store')).body;
  const c = await s.signUp('customer');
  assert.equal(
    (await c.post('/v1/orders', { ...order(), merchantId: store.id, items: [{ offerId: o.id, quantity: 1 }], expectedTotalPaise: 100 }, s.key())).body.error
      .code,
    'store_unavailable',
  );
});
