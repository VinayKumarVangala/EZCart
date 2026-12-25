// Starts an isolated API and worker: own database, Redis database, queue namespace and ports.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import amqp from 'amqplib';
import { Redis } from 'ioredis';
import { Database, migrate } from '@ezcart/shared';

const dist = (f) => fileURLToPath(new URL(`../../apps/api-gateway/dist/${f}`, import.meta.url));
const need = (k) =>
  process.env[k] ??
  (() => {
    throw new Error(`${k} is not set; run npm run setup`);
  })();
export const PASSWORD = `test-${randomUUID()}`;
export const HYD = { lat: 17.44, lng: 78.4 };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = async () => {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  s.close();
  await once(s, 'close');
  return port;
};

export async function eventually(fn, what, ms = 15_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      last = err;
    }
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`, { cause: last });
}

export async function startStack(name, { redisDb, env = {}, worker = true } = {}) {
  const dbName = `ezcart_test_${name}`;
  const adminDb = new Database(need('DATABASE_URL'), 1, 'test-admin');
  await adminDb.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await adminDb.query(`CREATE DATABASE ${dbName}`);
  const url = new URL(need('DATABASE_URL'));
  url.pathname = `/${dbName}`;
  const db = new Database(url.href, 4, 'test');
  await migrate(db, fileURLToPath(new URL('../../infrastructure/database/migrations', import.meta.url)));

  const redisUrl = `${need('REDIS_URL')}/${redisDb}`;
  const redis = new Redis(redisUrl);
  await redis.flushdb();
  const [port, metricsPort, workerMetrics] = [await freePort(), await freePort(), await freePort()];
  const namespace = `test-${name}`;
  const childEnv = {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: url.href,
    REDIS_URL: redisUrl,
    API_PORT: String(port),
    METRICS_PORT: String(metricsPort),
    MESSAGING_NAMESPACE: namespace,
    DEV_PANEL_ENABLED: 'true',
    WEB_ORIGIN: 'http://localhost:3000',
    LOG_LEVEL: 'warn',
    ...env,
  };
  const children = new Set();
  let logs = '';
  const run = (file, extra = {}) => {
    const p = spawn(process.execPath, [dist(file)], { env: { ...childEnv, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => (logs += d));
    p.stderr.on('data', (d) => (logs += d));
    children.add(p);
    p.on('exit', () => children.delete(p));
    return p;
  };
  const startWorker = (extra) => run('worker.js', { METRICS_PORT: String(workerMetrics - 1), ...extra });
  run('main.js');
  const base = `http://127.0.0.1:${port}`;
  try {
    await eventually(async () => (await fetch(`${base}/health/ready`)).ok, 'the API', 20_000);
  } catch (err) {
    throw new Error(`API did not start:\n${logs}`, { cause: err });
  }
  if (worker) startWorker();

  let ip = 0;
  /** A browser-like client with its own cookie jar and address. */
  const client = () => {
    const address = `203.0.113.${++ip}`;
    let cookie = '';
    const call = async (method, path, body, headers = {}) => {
      const r = await fetch(base + path, {
        method,
        headers: {
          'x-forwarded-for': address,
          ...(method === 'GET' ? {} : { 'x-ezcart-csrf': '1' }),
          ...(cookie ? { cookie } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const text = await r.text();
      return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null };
    };
    return {
      get: (p, h) => call('GET', p, undefined, h),
      post: (p, b = {}, h) => call('POST', p, b, h),
      put: (p, b, h) => call('PUT', p, b, h),
      patch: (p, b, h) => call('PATCH', p, b, h),
      get cookie() {
        return cookie;
      },
      set cookie(v) {
        cookie = v;
      },
    };
  };
  const signUp = async (role) => {
    const c = client();
    const email = `${role}-${randomUUID()}@ezcart.test`;
    const r = await c.post('/v1/auth/register', { email, name: `Test ${role}`, password: PASSWORD, role: role === 'admin' ? 'customer' : role });
    if (r.status !== 201) throw new Error(`register: ${r.status} ${JSON.stringify(r.body)}`);
    c.user = r.body.user;
    c.email = email;
    if (role === 'admin') await db.query("UPDATE identity.users SET role = 'admin' WHERE id = $1", [c.user.id]);
    return c;
  };
  const key = () => ({ 'idempotency-key': randomUUID() });
  /** An approved store with listings. Returns the merchant client, store and offers. */
  const openStore = async (admin, items, at = HYD) => {
    const m = await signUp('merchant');
    const { store } = (await m.put('/v1/merchant/store', { name: 'Test Store', area: 'Madhapur', ...at })).body;
    await admin.post(`/v1/admin/merchants/${store.id}/review`, { status: 'active' });
    const r = await m.post('/v1/merchant/catalogue', { items }, key());
    if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    return { m, store, offers: (await m.get('/v1/merchant/offers')).body.offers, ingest: r.body };
  };
  const stop = async () => {
    await Promise.all(
      [...children].map((p) => {
        p.kill();
        return once(p, 'exit');
      }),
    );
    const conn = await amqp.connect(need('RABBITMQ_URL'));
    const ch = await conn.createChannel();
    for (const q of ['delivery.orders', 'orders.delivery-status', 'search.catalogue-version'])
      for (const s of ['', '.retry', '.dead']) await ch.deleteQueue(`${namespace}.${q}${s}`);
    await ch.deleteExchange(`${namespace}.events`);
    await conn.close();
    await redis.flushdb();
    redis.disconnect();
    await db.close();
    await adminDb.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await adminDb.close();
  };
  return {
    db,
    redis,
    namespace,
    client,
    signUp,
    openStore,
    key,
    stop,
    startWorker,
    logs: () => logs,
    metricsUrl: `http://127.0.0.1:${metricsPort}/metrics`,
    base,
  };
}
