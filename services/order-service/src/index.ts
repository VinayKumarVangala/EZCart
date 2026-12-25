import { createHash } from 'node:crypto';
import type { CatalogueService } from '@ezcart/catalogue-service';
import type { Actor, EventEnvelope, EventPayload, PlaceOrder } from '@ezcart/contracts';
import { audit, conflict, notFound, publish, type Consumer, type Database, type Tx } from '@ezcart/shared';

export type OrderStatus = 'placed' | 'accepted' | 'picked_up' | 'delivered' | 'cancelled';
/** The only legal state changes. */
const NEXT: Record<OrderStatus, readonly OrderStatus[]> = {
  placed: ['accepted', 'cancelled'],
  accepted: ['picked_up'],
  picked_up: ['delivered'],
  delivered: [],
  cancelled: [],
};
export const canTransition = (from: OrderStatus, to: OrderStatus) => NEXT[from].includes(to);

interface Row {
  id: string;
  number: number;
  customer_id: string;
  merchant_id: string;
  merchant_name: string;
  status: OrderStatus;
  total_paise: number;
  address: string;
  lat: number;
  lng: number;
  request_hash: string;
  created_at: Date;
}

const LIST = `SELECT o.id, o.number, o.status, o.merchant_name AS "merchantName", o.total_paise AS "totalPaise", o.address, o.created_at AS "createdAt",
  (SELECT json_agg(json_build_object('name', i.name, 'quantity', i.quantity, 'unitPricePaise', i.unit_price_paise) ORDER BY i.name) FROM orders.items i WHERE i.order_id = o.id) AS items
  FROM orders.orders o`;

export class OrderService {
  constructor(
    private readonly db: Database,
    private readonly catalogue: CatalogueService,
  ) {}

  /** Stock, order, items and event commit together. A repeated key returns the original order. */
  async place(customer: Actor, input: PlaceOrder, idempotencyKey: string): Promise<{ id: string; number: number; replayed: boolean }> {
    const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const existing = async (db: Pick<Database, 'query'>) => {
      const [o] = await db.query<Row>('SELECT * FROM orders.orders WHERE customer_id = $1 AND idempotency_key = $2', [customer.id, idempotencyKey]);
      if (!o) return null;
      if (o.request_hash !== requestHash) throw conflict('idempotency_mismatch', 'This Idempotency-Key was used for a different order');
      return { id: o.id, number: o.number, replayed: true };
    };
    const before = await existing(this.db);
    if (before) return before;
    try {
      return await this.db.transaction(async (tx) => {
        const { merchant, lines } = await this.catalogue.reserve(tx, input.merchantId, input.items);
        const total = lines.reduce((s, l) => s + l.unitPricePaise * l.quantity, 0);
        if (total !== input.expectedTotalPaise) throw conflict('price_changed', 'Prices changed since you added these items', { totalPaise: total });
        const { rows } = await tx.query<Row>(
          `INSERT INTO orders.orders (customer_id, merchant_id, merchant_name, total_paise, address, lat, lng, idempotency_key, request_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
          [customer.id, merchant.id, merchant.name, total, input.address, input.lat, input.lng, idempotencyKey, requestHash],
        );
        const order = rows[0]!;
        await tx.query(
          `INSERT INTO orders.items (order_id, offer_id, product_id, name, unit_price_paise, quantity)
           SELECT $1, * FROM unnest($2::uuid[], $3::uuid[], $4::text[], $5::int[], $6::int[])`,
          [
            order.id,
            lines.map((l) => l.offerId),
            lines.map((l) => l.productId),
            lines.map((l) => l.name),
            lines.map((l) => l.unitPricePaise),
            lines.map((l) => l.quantity),
          ],
        );
        await this.note(tx, order.id, 'placed');
        await publish(tx, 'order.placed.v1', this.snapshot(order, merchant));
        return { id: order.id, number: order.number, replayed: false };
      });
    } catch (err) {
      // A concurrent request with the same key won the race; this attempt was fully rolled back.
      if ((err as { constraint?: string }).constraint === 'orders_customer_id_idempotency_key_key') return (await existing(this.db))!;
      throw err;
    }
  }

  listForCustomer(customerId: string, page: number) {
    return this.db.query(`${LIST} WHERE o.customer_id = $1 ORDER BY o.number DESC LIMIT 20 OFFSET $2`, [customerId, (page - 1) * 20]);
  }

  listForMerchant(merchantId: string, page: number) {
    return this.db.query(`${LIST} WHERE o.merchant_id = $1 ORDER BY (o.status = 'placed') DESC, o.number DESC LIMIT 20 OFFSET $2`, [
      merchantId,
      (page - 1) * 20,
    ]);
  }

  /** Someone else's order is reported as missing, so ids cannot be probed. */
  async get(customerId: string, id: string) {
    const [order] = await this.db.query(`${LIST} WHERE o.id = $1 AND o.customer_id = $2`, [id, customerId]);
    if (!order) throw notFound('Order');
    const history = await this.db.query('SELECT status, note, at FROM orders.history WHERE order_id = $1 ORDER BY id', [id]);
    return { ...order, history };
  }

  cancelByCustomer(actor: Actor, id: string) {
    return this.change(id, 'cancelled', (o) => o.customer_id === actor.id, actor.id, 'Cancelled by customer');
  }

  decide(actor: Actor, merchantId: string, id: string, action: 'accept' | 'reject') {
    return this.change(
      id,
      action === 'accept' ? 'accepted' : 'cancelled',
      (o) => o.merchant_id === merchantId,
      actor.id,
      action === 'accept' ? 'Accepted by the store' : 'Declined by the store',
    );
  }

  private change(id: string, to: 'accepted' | 'cancelled', allowed: (o: Row) => boolean, actorId: string, note: string) {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<Row>('SELECT * FROM orders.orders WHERE id = $1 FOR UPDATE', [id]);
      const o = rows[0];
      if (!o || !allowed(o)) throw notFound('Order');
      if (o.status === to) return { id, status: to }; // a repeated request is harmless
      if (!canTransition(o.status, to)) throw conflict('invalid_transition', `This order is already ${o.status.replace('_', ' ')}`);
      await tx.query('UPDATE orders.orders SET status = $2 WHERE id = $1', [id, to]);
      await this.note(tx, id, to, note);
      if (to === 'cancelled') {
        const items = await tx.query<{ offer_id: string; quantity: number }>(
          'SELECT offer_id, quantity FROM orders.items WHERE order_id = $1 ORDER BY offer_id',
          [id],
        );
        await this.catalogue.adjustStock(
          tx,
          items.rows.map((i) => ({ offerId: i.offer_id, delta: i.quantity })),
        );
      }
      const merchant = await this.catalogue.merchantById(tx, o.merchant_id);
      await publish(tx, to === 'accepted' ? 'order.accepted.v1' : 'order.cancelled.v1', this.snapshot(o, merchant));
      await audit(tx, actorId, `order.${to}`, id);
      return { id, status: to };
    });
  }

  private snapshot(o: Row, m: { name: string; lat: number; lng: number }): EventPayload<'order.placed.v1'> {
    return {
      orderId: o.id,
      orderNumber: o.number,
      customerId: o.customer_id,
      merchantId: o.merchant_id,
      pickup: { name: m.name, lat: m.lat, lng: m.lng },
      drop: { address: o.address, lat: o.lat, lng: o.lng },
    };
  }

  private note(tx: Tx, orderId: string, status: string, note: string | null = null) {
    return tx.query('INSERT INTO orders.history (order_id, status, note) VALUES ($1, $2, $3)', [orderId, status, note]);
  }

  async stats(): Promise<Record<string, number>> {
    const rows = await this.db.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM orders.orders GROUP BY status');
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  }

  /** Mirrors delivery progress onto the order. */
  readonly deliveryConsumer: Consumer = {
    name: 'orders.delivery-status',
    types: ['delivery.status_changed.v1'],
    handle: async (event, tx) => {
      const { orderId, status, partnerName } = (event as EventEnvelope<'delivery.status_changed.v1'>).payload;
      const { rows } = await tx.query<Row>('SELECT * FROM orders.orders WHERE id = $1 FOR UPDATE', [orderId]);
      const o = rows[0];
      if (!o || o.status === 'cancelled') return;
      if (status === 'assigned') {
        await this.note(tx, orderId, 'assigned', partnerName ? `${partnerName} will deliver your order` : null);
        return;
      }
      if (o.status === status || o.status === 'delivered') return;
      // Events can arrive out of order; throwing schedules a retry after the earlier one lands.
      if (!canTransition(o.status, status)) throw new Error(`order is ${o.status}, not ready for ${status}`);
      await tx.query('UPDATE orders.orders SET status = $2 WHERE id = $1', [orderId, status]);
      await this.note(tx, orderId, status);
    },
  };
}
