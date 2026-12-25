/**
 * Checks a running single-container deployment from outside, as a browser behind Cloudflare would.
 *   node tests/deployment/render-smoke.mjs <base url> <public origin>   with DEMO_PASSWORD set
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const [base = 'http://127.0.0.1:10000', origin = base] = process.argv.slice(2);
const HERE = { lat: 17.4483, lng: 78.3915 };
const started = performance.now();
const step = (name) => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)} s  ${name}`);

async function until(what, seconds, probe) {
  const end = performance.now() + seconds * 1000;
  let last;
  while (performance.now() < end) {
    last = await probe().catch((err) => err.message);
    if (last === true) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timed out waiting for ${what}: ${JSON.stringify(last)}`);
}
const call = (path, { ip = '203.0.113.10', body, headers = {} } = {}) =>
  fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'cf-connecting-ip': ip,
      ...(body ? { 'content-type': 'application/json', 'x-ezcart-csrf': '1', origin } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const json = async (path, options) => {
  const r = await call(path, options);
  const body = await r.json();
  assert.ok(r.ok, `${path}: ${r.status} ${JSON.stringify(body)}`);
  return { r, body };
};

await until('the health check', 600, async () => (await call('/healthz')).ok);
step('health check answers');
await until('the website', 120, async () => (await call('/')).ok);
const html = await (await call('/')).text();
const asset = /\/_next\/static\/[^"]+\.js/.exec(html)?.[0];
assert.ok(asset && (await call(asset)).ok, 'a script of the page loads');
step('website and its scripts load');

// Not only absent from the menu: internal endpoints must not be reachable at all.
for (const path of ['/health/ready', '/metrics', '/v1/home']) assert.equal((await call(path)).status, 404, path);
step('internal endpoints are not public');

const search = (await json(`/api/search?q=samsng&lat=${HERE.lat}&lng=${HERE.lng}`)).body;
const product = search.items.find((p) => p.offer?.stock !== 0 && p.offer);
assert.ok(product, 'search finds seeded products without SearchSmart');
step(`search returned ${search.items.length} products`);

const login = await json('/api/auth/login', { body: { email: 'customer@ezcart.test', password: process.env.DEMO_PASSWORD } });
const cookie = login.r.headers.get('set-cookie');
assert.match(cookie, /HttpOnly/i);
if (origin.startsWith('https:')) assert.match(cookie, /Secure/i);
const auth = { cookie: cookie.split(';')[0] };
step('signed in');

const placed = await json('/api/orders', {
  headers: { ...auth, 'idempotency-key': randomUUID() },
  body: {
    merchantId: product.offer.store.id,
    items: [{ offerId: product.offer.id, quantity: 1 }],
    address: '12 Test Road',
    ...HERE,
    expectedTotalPaise: product.offer.pricePaise,
  },
});
await until('a delivery partner', 120, async () => {
  const o = (await json(`/api/orders/${placed.body.id}`, { headers: auth })).body;
  return o.history.some((h) => h.status === 'assigned') || o.status;
});
step('worker assigned the order through the message broker');

const guess = (ip, i) =>
  call('/api/auth/login', { ip, headers: { 'x-forwarded-for': `198.51.100.${i}` }, body: { email: 'nobody@ezcart.test', password: 'wrong-password' } });
const statuses = [];
for (let i = 0; i < 25 && statuses.at(-1) !== 429; i++) statuses.push((await guess('203.0.113.66', i)).status);
assert.equal(statuses.at(-1), 429, `forged addresses must not avoid the limit: ${statuses}`);
assert.equal((await guess('203.0.113.77', 1)).status, 401, 'another visitor is unaffected');
step(`sign-in limited after ${statuses.length - 1} attempts, per visitor`);
