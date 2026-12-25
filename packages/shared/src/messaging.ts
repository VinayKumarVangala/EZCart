import { EVENTS, type EventEnvelope, type EventType } from '@ezcart/contracts';
import { ROOT_CONTEXT, SpanKind, SpanStatusCode, propagation, trace } from '@opentelemetry/api';
import { connect, type ChannelModel, type ConfirmChannel, type ConsumeMessage } from 'amqplib';
import type { Database, Tx } from './db.js';
import { logger, metrics, requestContext } from './observability.js';

const MAX_ATTEMPTS = 6;
const RETRY_DELAY_MS = 2_000;

export interface Consumer {
  name: string;
  types: readonly EventType[];
  /** Runs inside the transaction that also records the event as processed. */
  handle(event: EventEnvelope, tx: Tx): Promise<void>;
  /** Optional best-effort work after commit, such as cache invalidation. */
  afterCommit?(event: EventEnvelope): Promise<void>;
}

/** Wraps a handler so that a redelivered event has no second effect. */
export async function processOnce(db: Database, consumer: Consumer, event: EventEnvelope): Promise<'processed' | 'duplicate'> {
  const fresh = await db.transaction(async (tx) => {
    const r = await tx.query('INSERT INTO platform.processed_events (consumer, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [consumer.name, event.id]);
    if (r.rowCount === 0) return false;
    await consumer.handle(event, tx);
    return true;
  });
  await consumer.afterCommit?.(event);
  return fresh ? 'processed' : 'duplicate';
}

/**
 * Relays the outbox to RabbitMQ and runs consumers. Delivery is at least once on both hops, and
 * processOnce() makes the effect happen once. Failures retry with a delay, then go to a dead-letter queue.
 */
export class MessageBus {
  private conn: ChannelModel | null = null;
  private channel: ConfirmChannel | null = null;
  private stopping = false;
  private relaying: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly url: string,
    private readonly db: Database,
    private readonly consumers: readonly Consumer[],
    private readonly namespace = 'ezcart',
  ) {}

  private get exchange() {
    return `${this.namespace}.events`;
  }
  private queue(c: Consumer, suffix = '') {
    return `${this.namespace}.${c.name}${suffix}`;
  }

  get connected() {
    return this.channel !== null;
  }

  async start(): Promise<void> {
    void this.connectLoop();
    const tick = () => {
      this.relaying = this.relayOnce()
        .then((n) => n)
        .catch((err: Error) => {
          logger.warn({ err: err.message }, 'outbox relay failed; will retry');
          return 0;
        })
        .then((n) => {
          if (!this.stopping) this.timer = setTimeout(tick, n > 0 ? 0 : 200);
        });
    };
    tick();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.relaying;
    await this.conn?.close().catch(() => {});
  }

  private async connectLoop(): Promise<void> {
    for (let attempt = 1; !this.stopping; attempt++) {
      try {
        const conn = await connect(this.url, { timeout: 5_000 });
        const closed = new Promise<void>((resolve) => conn.once('close', () => resolve()));
        conn.on('error', (err: Error) => logger.warn({ err: err.message }, 'rabbitmq connection error'));
        const ch = await conn.createConfirmChannel();
        ch.on('error', (err: Error) => {
          logger.error({ err: err.message }, 'rabbitmq channel error');
          void conn.close().catch(() => {});
        });
        await this.setup(ch);
        this.conn = conn;
        this.channel = ch;
        attempt = 0;
        logger.info({ consumers: this.consumers.map((c) => c.name) }, 'rabbitmq connected');
        await closed;
      } catch (err) {
        logger.warn({ err: (err as Error).message }, 'rabbitmq unavailable; events stay in the outbox');
      }
      this.channel = null;
      this.conn = null;
      if (!this.stopping) await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** attempt, 10_000)));
    }
  }

  private async setup(ch: ConfirmChannel): Promise<void> {
    await ch.assertExchange(this.exchange, 'topic', { durable: true });
    await ch.prefetch(8);
    for (const c of this.consumers) {
      await ch.assertQueue(this.queue(c), { durable: true });
      await ch.assertQueue(this.queue(c, '.dead'), { durable: true, messageTtl: 14 * 86_400_000, maxLength: 10_000 });
      await ch.assertQueue(this.queue(c, '.retry'), { durable: true, messageTtl: RETRY_DELAY_MS, deadLetterExchange: '', deadLetterRoutingKey: this.queue(c) });
      for (const t of c.types) await ch.bindQueue(this.queue(c), this.exchange, t);
      await ch.consume(this.queue(c), (msg) => void (msg && this.onMessage(ch, c, msg)));
    }
  }

  private async onMessage(ch: ConfirmChannel, c: Consumer, msg: ConsumeMessage): Promise<void> {
    const attempts = Number(msg.properties.headers?.['x-attempts'] ?? 0) + 1;
    const forward = async (queue: string, reason: string) => {
      ch.sendToQueue(queue, msg.content, { persistent: true, headers: { ...msg.properties.headers, 'x-attempts': attempts, 'x-error': reason.slice(0, 300) } });
      await ch.waitForConfirms();
    };
    try {
      let event: EventEnvelope;
      try {
        event = JSON.parse(msg.content.toString()) as EventEnvelope;
        EVENTS[event.type].parse(event.payload);
      } catch (err) {
        logger.error({ consumer: c.name, err: (err as Error).message }, 'malformed event dead-lettered');
        metrics.events.inc({ consumer: c.name, outcome: 'dead' });
        await forward(this.queue(c, '.dead'), 'malformed');
        ch.ack(msg);
        return;
      }
      const parent = propagation.extract(ROOT_CONTEXT, msg.properties.headers ?? {});
      const work = () =>
        trace.getTracer('ezcart').startActiveSpan(`${c.name} ${event.type}`, { kind: SpanKind.CONSUMER }, parent, async (span) => {
          try {
            const outcome = await processOnce(this.db, c, event);
            metrics.events.inc({ consumer: c.name, outcome });
          } catch (err) {
            const dead = attempts >= MAX_ATTEMPTS;
            logger[dead ? 'error' : 'warn'](
              { consumer: c.name, event: event.type, eventId: event.id, attempts, err: (err as Error).message },
              dead ? 'event dead-lettered' : 'event will be retried',
            );
            metrics.events.inc({ consumer: c.name, outcome: dead ? 'dead' : 'retry' });
            span.setStatus({ code: SpanStatusCode.ERROR });
            await forward(this.queue(c, dead ? '.dead' : '.retry'), (err as Error).message);
          } finally {
            span.end();
          }
        });
      await requestContext.run({ correlationId: event.correlationId ?? event.id }, work);
      ch.ack(msg);
    } catch (err) {
      // The channel died mid-flight. The broker redelivers the unacknowledged message.
      logger.warn({ err: (err as Error).message }, 'message not acknowledged');
    }
  }

  /** Publishes one batch. Rows stay locked until the broker confirms, so several workers can relay. */
  private async relayOnce(): Promise<number> {
    const ch = this.channel;
    if (!ch) return 0;
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{
        id: number;
        event_id: string;
        type: EventType;
        payload: never;
        correlation_id: string | null;
        traceparent: string | null;
        created_at: Date;
      }>('SELECT * FROM platform.outbox WHERE published_at IS NULL ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED');
      if (rows.length === 0) return 0;
      for (const r of rows) {
        const event: EventEnvelope = {
          id: r.event_id,
          type: r.type,
          occurredAt: r.created_at.toISOString(),
          correlationId: r.correlation_id,
          payload: r.payload,
        };
        ch.publish(this.exchange, r.type, Buffer.from(JSON.stringify(event)), {
          persistent: true,
          contentType: 'application/json',
          messageId: r.event_id,
          headers: r.traceparent ? { traceparent: r.traceparent } : {},
        });
      }
      await ch.waitForConfirms();
      await tx.query('UPDATE platform.outbox SET published_at = now() WHERE id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
      return rows.length;
    });
  }
}

/** Retention for tables that otherwise only grow. */
export async function pruneOperationalData(db: Database): Promise<void> {
  await db.query("DELETE FROM platform.outbox WHERE published_at < now() - interval '7 days'");
  await db.query("DELETE FROM platform.processed_events WHERE processed_at < now() - interval '30 days'");
}
