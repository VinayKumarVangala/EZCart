import assert from 'node:assert/strict';
import test from 'node:test';
import { Database, isDatabaseUnavailable } from './db.js';
import { AppError } from './errors.js';

test('outages are told apart from query defects', () => {
  const coded = (code: string) => Object.assign(new Error('x'), { code });
  for (const c of ['ECONNREFUSED', '57P01', '53300', '08006', '57014']) assert.equal(isDatabaseUnavailable(coded(c)), true, c);
  for (const c of ['23505', '42P01', '22001']) assert.equal(isDatabaseUnavailable(coded(c)), false, c);
  assert.equal(isDatabaseUnavailable(new Error('timeout exceeded when trying to connect')), true);
});

test('an unreachable database is a 503 for queries and transactions', async () => {
  const db = new Database('postgres://u@127.0.0.1:1/x', 1, 'test'); // nothing listens on port 1
  const is503 = (e: unknown) => e instanceof AppError && e.status === 503;
  await assert.rejects(db.query('SELECT 1'), is503);
  await assert.rejects(
    db.transaction(async () => 1),
    is503,
  );
  await db.close();
});
