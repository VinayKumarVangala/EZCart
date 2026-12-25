import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { context, propagation } from '@opentelemetry/api';
import pg from 'pg';
import { AppError } from './errors.js';
import { logger, requestContext } from './observability.js';
import { EVENTS, type EventPayload, type EventType } from '@ezcart/contracts';

pg.types.setTypeParser(pg.types.builtins.INT8, (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError('bigint column exceeds the safe integer range');
  return n;
});

export type Tx = pg.PoolClient;
export interface Queryable {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

/** Server is down, restarting, out of connections, or cancelled a slow statement. Not a defect in the query. */
export function isDatabaseUnavailable(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = String((err as { code?: unknown }).code ?? '');
  if (/^(08...|53300|57014|57P0[1-3]|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE)$/.test(code)) return true;
  // The pool raises these two without a code.
  return /^(timeout exceeded when trying to connect|Connection terminated)/.test(err.message);
}

const asUnavailable = (err: unknown): unknown => {
  if (!isDatabaseUnavailable(err)) return err;
  logger.error({ err }, 'database unavailable');
  return new AppError(503, 'unavailable', 'The service is temporarily unavailable. Please try again shortly');
};

export class Database {
  readonly pool: pg.Pool;
  constructor(url: string, max: number, name: string) {
    this.pool = new pg.Pool({
      connectionString: url,
      max,
      application_name: name,
      connectionTimeoutMillis: 3_000,
      idleTimeoutMillis: 30_000,
      // Default 0.6 misses common typos (samsng/samsung scores 0.57). Below 0.4, unrelated products match.
      options: '-c pg_trgm.word_similarity_threshold=0.4',
      statement_timeout: 5_000,
      idle_in_transaction_session_timeout: 10_000,
    });
    this.pool.on('error', (err) => logger.error({ err }, 'idle database client failed'));
  }
  async query<R extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<R[]> {
    try {
      return (await this.pool.query<R>(sql, params)).rows;
    } catch (err) {
      throw asUnavailable(err);
    }
  }
  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect().catch((err: unknown) => {
      throw asUnavailable(err);
    });
    let broken: Error | undefined;
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch((e: Error) => (broken = e));
      throw asUnavailable(err);
    } finally {
      client.release(broken);
    }
  }
  close() {
    return this.pool.end();
  }
}

/** Transactional outbox: the event is stored atomically with the state change it describes. */
export async function publish<T extends EventType>(tx: Tx, type: T, payload: EventPayload<T>): Promise<void> {
  // Empty unless tracing is on. Lets the consumer continue this request's trace.
  const carrier: { traceparent?: string } = {};
  propagation.inject(context.active(), carrier);
  await tx.query('INSERT INTO platform.outbox (type, payload, correlation_id, traceparent) VALUES ($1, $2, $3, $4)', [
    type,
    EVENTS[type].parse(payload),
    requestContext.getStore()?.correlationId ?? null,
    carrier.traceparent ?? null,
  ]);
}

export async function audit(db: Queryable, actorId: string | null, action: string, entityId: string | null, detail: object = {}): Promise<void> {
  await db.query('INSERT INTO platform.audit_log (actor_id, action, entity_id, detail, correlation_id) VALUES ($1, $2, $3, $4, $5)', [
    actorId,
    action,
    entityId,
    detail,
    requestContext.getStore()?.correlationId ?? null,
  ]);
}

/** Applies numbered .sql files once each, in order, under an advisory lock. Forward-only. */
export async function migrate(db: Database, dir: string): Promise<string[]> {
  const client = await db.pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SET statement_timeout = 0');
    await client.query('SELECT pg_advisory_lock(727274)');
    await client.query('CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await client.query<{ name: string }>('SELECT name FROM public.schema_migrations')).rows.map((r) => r.name));
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await client.query('BEGIN');
      try {
        await client.query(await readFile(join(dir, name), 'utf8'));
        await client.query('INSERT INTO public.schema_migrations (name) VALUES ($1)', [name]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${name} failed: ${(err as Error).message}`, { cause: err });
      }
      applied.push(name);
    }
  } finally {
    client.release(true); // also drops the session-level lock and timeout
  }
  return applied;
}
