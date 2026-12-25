import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CircuitBreaker, Diagnostics, Semaphore, SingleFlight, loadConfig } from './index.js';

const fail = async () => {
  throw new Error('boom');
};

test('breaker opens, short-circuits, then recovers through one trial call', async () => {
  let now = 1000;
  const b = new CircuitBreaker('x', 2, 100, () => now);
  await assert.rejects(b.run(fail), /boom/);
  await assert.rejects(b.run(fail), /boom/);
  assert.equal(b.state, 'open');
  let called = false;
  await assert.rejects(
    b.run(async () => {
      called = true;
    }),
    /circuit is open/,
  );
  assert.equal(called, false);
  now += 100;
  assert.equal(b.state, 'half-open');
  const slow = b.run(() => new Promise((r) => setTimeout(() => r(1), 5)));
  await assert.rejects(
    b.run(async () => 2),
    /circuit is open/,
  );
  assert.equal(await slow, 1);
  assert.equal(b.state, 'closed');
});

test('single flight shares concurrent work but not later work', async () => {
  const f = new SingleFlight();
  let n = 0;
  const job = async () => {
    await new Promise((r) => setTimeout(r, 5));
    return ++n;
  };
  assert.deepEqual(await Promise.all([f.run('k', job), f.run('k', job)]), [1, 1]);
  assert.equal(await f.run('k', job), 2);
});

test('diagnostics summarise only what was recorded', () => {
  const d = new Diagnostics(4);
  assert.deepEqual(d.summary(), []);
  for (const ms of [9, 1, 2, 3, 4]) d.record('c', { algorithm: 'a', ms, workload: 1 });
  const [s] = d.summary();
  assert.equal(s!.operations, 5);
  assert.equal(s!.samples, 4);
  assert.equal(s!.p95Ms, 4);
});

test('config errors name variables without leaking values', () => {
  assert.throws(
    () => loadConfig({ DATABASE_URL: 'postgres://u:hunter2@h/d', PSEUDONYM_SECRET: 'short-s3cret' }),
    (e: Error) => /PSEUDONYM_SECRET/.test(e.message) && !/hunter2|s3cret/.test(e.message),
  );
});

test('semaphore bounds concurrency, queues, then refuses', async () => {
  const s = new Semaphore(2, 3);
  let now = 0;
  let peak = 0;
  const job = async () => {
    peak = Math.max(peak, ++now);
    await new Promise((r) => setTimeout(r, 5));
    now--;
  };
  const r = await Promise.allSettled(Array.from({ length: 7 }, () => s.run(job)));
  assert.equal(peak, 2);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 5);
  await assert.rejects(s.run(fail), /boom/);
  await s.run(job); // slots are returned after failures
});
