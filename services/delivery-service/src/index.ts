import type { Actor, EventEnvelope } from '@ezcart/contracts';
import { GridIndex, type Place } from '@ezcart/nearest-place-finder';
import { conflict, diagnostics, logger, notFound, publish, type Consumer, type Database, type Tx } from '@ezcart/shared';

const MAX_PICKUP_METERS = 8_000;
const CANDIDATES = 5;

interface Delivery {
  id: string;
  order_id: string;
  partner_id: string | null;
  pickup_lat: number;
  pickup_lng: number;
  ready: boolean;
  status: 'searching' | 'assigned' | 'picked_up' | 'delivered' | 'cancelled';
}

export class DeliveryService {
  constructor(private readonly db: Database) {}

  async setPartner(actor: Actor, input: { available: boolean; lat: number; lng: number }) {
    await this.db.query(
      `INSERT INTO delivery.partners (user_id, name, lat, lng, available) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, available = excluded.available, updated_at = now()`,
      [actor.id, actor.name, input.lat, input.lng, input.available],
    );
    return this.dashboard(actor.id);
  }

  async dashboard(partnerId: string) {
    const [partner] = await this.db.query('SELECT lat, lng, available, active_delivery_id AS "activeDeliveryId" FROM delivery.partners WHERE user_id = $1', [
      partnerId,
    ]);
    const deliveries = await this.db.query(
      `SELECT id, order_number AS "orderNumber", status, ready, pickup_name AS "pickupName", pickup_lat AS "pickupLat", pickup_lng AS "pickupLng",
              drop_address AS "dropAddress", drop_lat AS "dropLat", drop_lng AS "dropLng", distance_m AS "distanceMeters", created_at AS "createdAt"
       FROM delivery.deliveries WHERE partner_id = $1 ORDER BY (status IN ('assigned', 'picked_up')) DESC, created_at DESC LIMIT 20`,
      [partnerId],
    );
    return { partner: partner ?? null, deliveries };
  }

  async advance(partnerId: string, id: string, to: 'picked_up' | 'delivered') {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<Delivery>('SELECT * FROM delivery.deliveries WHERE id = $1 AND partner_id = $2 FOR UPDATE', [id, partnerId]);
      const d = rows[0];
      if (!d) throw notFound('Delivery');
      if (d.status === to) return { id, status: to };
      if (d.status !== (to === 'picked_up' ? 'assigned' : 'picked_up')) throw conflict('invalid_transition', `This delivery is ${d.status.replace('_', ' ')}`);
      if (to === 'picked_up' && !d.ready) throw conflict('not_ready', 'The store has not accepted this order yet');
      await tx.query('UPDATE delivery.deliveries SET status = $2, updated_at = now() WHERE id = $1', [id, to]);
      if (to === 'delivered') await tx.query('UPDATE delivery.partners SET active_delivery_id = NULL, updated_at = now() WHERE user_id = $1', [partnerId]);
      await publish(tx, 'delivery.status_changed.v1', { deliveryId: id, orderId: d.order_id, partnerName: null, status: to });
      return { id, status: to };
    });
  }

  /**
   * One handler for every order event. Each carries a full snapshot, so events may arrive in any
   * order: the row is created on first sight and a cancellation is final.
   */
  readonly orderConsumer: Consumer = {
    name: 'delivery.orders',
    types: ['order.placed.v1', 'order.accepted.v1', 'order.cancelled.v1'],
    handle: async (event, tx) => {
      const e = event as EventEnvelope<'order.placed.v1'>;
      const p = e.payload;
      await tx.query(
        `INSERT INTO delivery.deliveries (order_id, order_number, merchant_id, pickup_name, pickup_lat, pickup_lng, drop_address, drop_lat, drop_lng)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (order_id) DO NOTHING`,
        [p.orderId, p.orderNumber, p.merchantId, p.pickup.name, p.pickup.lat, p.pickup.lng, p.drop.address, p.drop.lat, p.drop.lng],
      );
      if (event.type === 'order.accepted.v1')
        await tx.query('UPDATE delivery.deliveries SET ready = true, updated_at = now() WHERE order_id = $1', [p.orderId]);
      if (event.type === 'order.cancelled.v1') {
        const { rows } = await tx.query<{ id: string }>(
          "UPDATE delivery.deliveries SET status = 'cancelled', updated_at = now() WHERE order_id = $1 AND status IN ('searching', 'assigned') RETURNING id",
          [p.orderId],
        );
        if (rows[0]) await tx.query('UPDATE delivery.partners SET active_delivery_id = NULL, updated_at = now() WHERE active_delivery_id = $1', [rows[0].id]);
      }
    },
    afterCommit: async () => {
      await this.assignPending();
    },
  };

  /**
   * Matches waiting deliveries to the nearest free partner, oldest first. The index proposes and the
   * conditional UPDATE decides, so two workers can never give one partner two deliveries.
   */
  async assignPending(): Promise<number> {
    return this.db.transaction(async (tx) => {
      const { rows: waiting } = await tx.query<Delivery>(
        "SELECT * FROM delivery.deliveries WHERE status = 'searching' ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED",
      );
      if (waiting.length === 0) return 0;
      const { rows: free } = await tx.query<Place & { name: string }>(
        'SELECT user_id AS id, name, lat, lng FROM delivery.partners WHERE available AND active_delivery_id IS NULL',
      );
      const index = GridIndex.from(free);
      let assigned = 0;
      for (const d of waiting) if (await this.assignOne(tx, d, index)) assigned++;
      if (assigned < waiting.length) logger.info({ waiting: waiting.length - assigned, freePartners: index.size }, 'deliveries still waiting for a partner');
      return assigned;
    });
  }

  private async assignOne(tx: Tx, d: Delivery, index: GridIndex<Place & { name: string }>): Promise<boolean> {
    const t = performance.now();
    const r = index.nearest({ lat: d.pickup_lat, lng: d.pickup_lng }, { k: CANDIDATES, maxMeters: MAX_PICKUP_METERS });
    diagnostics.record('DeliveryAssignment', {
      algorithm: 'exact-grid-rings',
      ms: performance.now() - t,
      workload: index.size,
      detail: { found: r.neighbors.length },
    });
    for (const { place, meters } of r.neighbors) {
      const claim = await tx.query(
        'UPDATE delivery.partners SET active_delivery_id = $2, updated_at = now() WHERE user_id = $1 AND available AND active_delivery_id IS NULL',
        [place.id, d.id],
      );
      index.remove(place.id);
      if (claim.rowCount === 0) continue;
      await tx.query("UPDATE delivery.deliveries SET status = 'assigned', partner_id = $2, distance_m = $3, updated_at = now() WHERE id = $1", [
        d.id,
        place.id,
        Math.round(meters),
      ]);
      await publish(tx, 'delivery.status_changed.v1', { deliveryId: d.id, orderId: d.order_id, partnerName: place.name, status: 'assigned' });
      return true;
    }
    return false;
  }

  async stats() {
    const [r] = await this.db.query<{ searching: number; free: number }>(
      `SELECT (SELECT count(*)::int FROM delivery.deliveries WHERE status = 'searching') AS searching,
              (SELECT count(*)::int FROM delivery.partners WHERE available AND active_delivery_id IS NULL) AS free`,
    );
    return r!;
  }
}
