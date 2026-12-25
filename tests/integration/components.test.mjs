// Algorithm packages checked against the real infrastructure they stand in for.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Redis } from 'ioredis';
import { RedisLimiter } from '@ezcart/api-rate-manager';
import { GridIndex } from '@ezcart/nearest-place-finder';
import { SearchSmartAdapter } from '@ezcart/search-smart-adapter';
import { Database } from '@ezcart/shared';

const sha1 = (x) => createHash('sha1').update(x).digest('hex');
let db;
const clients = [];
before(() => {
  db = new Database(process.env.DATABASE_URL, 1, 'test-components');
});
after(async () => {
  clients.forEach((c) => c.disconnect());
  await db.close();
});
const connect = () => {
  const r = new Redis(`${process.env.REDIS_URL}/4`);
  clients.push(r);
  return r;
};

test('grid neighbours match PostGIS on its sphere', async () => {
  let seed = 7;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const gen of [() => ({ lat: 17.2 + r() * 0.5, lng: 78.2 + r() * 0.5 }), () => ({ lat: r() * 178 - 89, lng: r() * 360 - 180 })]) {
    const places = Array.from({ length: 3000 }, (_, i) => ({ id: `p${i}`, ...gen() }));
    const queries = Array.from({ length: 40 }, gen);
    const grid = GridIndex.from(places);
    const rows = await db.query(
      `WITH p AS (SELECT id, ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography AS g FROM unnest($1::text[], $2::float8[], $3::float8[]) AS t(id, lat, lng)),
            q AS (SELECT n, ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography AS g FROM unnest($4::float8[], $5::float8[]) WITH ORDINALITY AS t(lat, lng, n))
       SELECT q.n::int, x.id, x.d FROM q CROSS JOIN LATERAL (SELECT id, ST_Distance(p.g, q.g, false) AS d FROM p ORDER BY d LIMIT 10) x ORDER BY q.n, x.d`,
      [places.map((p) => p.id), places.map((p) => p.lat), places.map((p) => p.lng), queries.map((q) => q.lat), queries.map((q) => q.lng)],
    );
    queries.forEach((q, i) => {
      const expected = rows.filter((x) => x.n === i + 1);
      const got = grid.nearest(q, { k: 10 }).neighbors;
      assert.deepEqual(
        got.map((n) => n.place.id),
        expected.map((x) => x.id),
      );
      got.forEach((n, j) => assert.ok(Math.abs(n.meters - expected[j].d) < Math.max(0.01, n.meters * 1e-6), `${n.meters} vs ${expected[j].d}`));
    });
  }
});

test('Redis limiter admits exactly the burst across concurrent instances', async () => {
  const policy = { name: `t${Date.now()}`, limit: 60, periodMs: 3_600_000, burst: 25 };
  const instances = Array.from({ length: 5 }, () => RedisLimiter.create(connect(), sha1, 'test:'));
  const out = await Promise.all(Array.from({ length: 200 }, (_, i) => instances[i % 5].consume([{ key: 'k', policy }])));
  assert.equal(out.filter((d) => d.allowed).length, 25);
  assert.ok(out.filter((d) => !d.allowed).every((d) => d.retryAfterMs > 0 && d.source === 'redis'));
  const ttl = await clients[0].pttl(`test:${policy.name}:k`);
  assert.ok(ttl > 0 && ttl <= 3_600_000, `ttl ${ttl}`);
});

test('Redis limiter consumes nothing when any policy denies, and survives a script flush', async () => {
  const redis = connect();
  const l = RedisLimiter.create(redis, sha1, 'test:');
  const id = Date.now();
  const tight = { name: `a${id}`, limit: 1, periodMs: 60_000 };
  const loose = { name: `b${id}`, limit: 5, periodMs: 60_000 };
  const both = [
    { key: 'k', policy: tight },
    { key: 'k', policy: loose },
  ];
  assert.equal((await l.consume(both)).allowed, true);
  await redis.script('FLUSH');
  for (let i = 0; i < 5; i++) assert.equal((await l.consume(both)).policy, tight.name);
  assert.equal((await l.consume([both[1]])).remaining, 3);
});

// Skipped only on request: CI has no SearchSmart checkout. Anywhere else, its absence is a failure.
test('live SearchSmart still honours the contract the adapter relies on', { skip: process.env.SKIP_LIVE_SEARCHSMART === '1' }, async () => {
  const a = new SearchSmartAdapter({
    baseUrl: process.env.SEARCHSMART_URL,
    secret: 'integration-test-secret',
    dataset: { seed: 20260412, uniqueTermCount: 100_000 },
    timeoutMs: 3_000,
  });
  const exact = await a.search('laptop', null);
  assert.equal(exact.corrected, false);
  assert.ok(exact.suggestions.length > 0 && exact.productRefs.length > 0);
  const typo = await a.search('samsng', null);
  assert.deepEqual([typo.corrected, typo.query], [true, 'samsung']);
  const both = await a.compare('laptop');
  assert.equal(both.linear.termsScanned, 100_000);
  const other = new SearchSmartAdapter({
    baseUrl: process.env.SEARCHSMART_URL,
    secret: 'integration-test-secret',
    dataset: { seed: 1, uniqueTermCount: 1 },
    timeoutMs: 3_000,
  });
  assert.deepEqual((await other.search('laptop', null)).productRefs, []);
});
