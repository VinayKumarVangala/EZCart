import { allocate } from '@ezcart/ad-pack';
import { audit, conflict, diagnostics, notFound, publish, type Database } from '@ezcart/shared';

export interface CampaignRow {
  id: string;
  merchantId: string;
  merchantName: string;
  productId: string;
  productName: string;
  category: string;
  costPaise: number;
  expectedValuePaise: number;
  budgetPaise: number;
  spentPaise: number;
  startsAt: Date;
  endsAt: Date;
  status: 'pending' | 'active' | 'rejected' | 'paused';
}
const CAMPAIGN = `id, merchant_id AS "merchantId", merchant_name AS "merchantName", product_id AS "productId", product_name AS "productName", category,
  cost_paise AS "costPaise", expected_value_paise AS "expectedValuePaise", budget_paise AS "budgetPaise", spent_paise AS "spentPaise",
  starts_at AS "startsAt", ends_at AS "endsAt", status`;
const LIVE = "status = 'active' AND starts_at <= now() AND ends_at > now()";
const ALLOCATION_HOURS = 24;

export interface AllocationSummary {
  id: string;
  budgetPaise: number;
  slots: number;
  candidates: number;
  algorithm: string;
  optimal: boolean;
  totalCostPaise: number;
  totalValuePaise: number;
  upperBoundPaise: number;
  createdAt: Date;
  expiresAt: Date;
  campaigns: { campaignId: string; merchantName: string; productName: string; costPaise: number; expectedValuePaise: number }[];
}

export class PromotionService {
  constructor(private readonly db: Database) {}

  async create(
    merchant: { id: string; name: string },
    product: { productId: string; productName: string; category: string },
    input: { costPaise: number; budgetPaise: number; expectedValuePaise: number; days: number },
  ): Promise<CampaignRow> {
    const [c] = await this.db.query<CampaignRow>(
      `INSERT INTO promotion.campaigns (merchant_id, merchant_name, product_id, product_name, category, cost_paise, expected_value_paise, budget_paise, starts_at, ends_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), now() + make_interval(days => $9)) RETURNING ${CAMPAIGN}`,
      [
        merchant.id,
        merchant.name,
        product.productId,
        product.productName,
        product.category,
        input.costPaise,
        input.expectedValuePaise,
        input.budgetPaise,
        input.days,
      ],
    );
    return c!;
  }

  listForMerchant(merchantId: string) {
    return this.db.query<CampaignRow>(`SELECT ${CAMPAIGN} FROM promotion.campaigns WHERE merchant_id = $1 ORDER BY created_at DESC LIMIT 100`, [merchantId]);
  }

  listAll() {
    return this.db.query<CampaignRow>(`SELECT ${CAMPAIGN} FROM promotion.campaigns ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 200`);
  }

  async review(actorId: string, id: string, status: 'active' | 'rejected' | 'paused'): Promise<CampaignRow> {
    const [c] = await this.db.query<CampaignRow>(`UPDATE promotion.campaigns SET status = $2 WHERE id = $1 RETURNING ${CAMPAIGN}`, [id, status]);
    if (!c) throw notFound('Campaign');
    await audit(this.db, actorId, `campaign.${status}`, id);
    return c;
  }

  /** Campaigns that are approved, in date, and can still afford a run. */
  eligible(db: Pick<Database, 'query'> = this.db) {
    return db.query<CampaignRow>(
      `SELECT ${CAMPAIGN} FROM promotion.campaigns WHERE ${LIVE} AND spent_paise + cost_paise <= budget_paise ORDER BY id LIMIT 2000`,
    );
  }

  /**
   * Selects campaigns and charges their budgets in one transaction. Runs are serialised by an
   * advisory lock, and a repeated idempotency key returns the first result without charging again.
   */
  async allocate(actorId: string, input: { budgetPaise: number; slots: number }, idempotencyKey: string): Promise<AllocationSummary> {
    const id = await this.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(727275)');
      const prior = await tx.query<{ id: string; budget_paise: number; slots: number }>(
        'SELECT id, budget_paise, slots FROM promotion.allocations WHERE idempotency_key = $1',
        [idempotencyKey],
      );
      if (prior.rows[0]) {
        if (prior.rows[0].budget_paise !== input.budgetPaise || prior.rows[0].slots !== input.slots)
          throw conflict('idempotency_mismatch', 'This Idempotency-Key was used for a different allocation');
        return prior.rows[0].id;
      }
      const { rows: campaigns } = await tx.query<CampaignRow>(
        `SELECT ${CAMPAIGN} FROM promotion.campaigns WHERE ${LIVE} AND spent_paise + cost_paise <= budget_paise ORDER BY id LIMIT 2000 FOR UPDATE`,
      );
      const t = performance.now();
      const result = allocate(
        campaigns.map((c) => ({ id: c.id, cost: c.costPaise, value: c.expectedValuePaise, group: c.merchantId })),
        { budget: input.budgetPaise, slots: input.slots },
        200_000,
      );
      diagnostics.record('AdPack', {
        algorithm: result.algorithm,
        ms: performance.now() - t,
        workload: campaigns.length,
        detail: { selected: result.selected.length, optimal: result.optimal, states: result.statesExplored, valuePaise: result.totalValue },
      });
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO promotion.allocations (idempotency_key, budget_paise, slots, candidates, algorithm, optimal, total_cost_paise, total_value_paise, upper_bound_paise, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now() + make_interval(hours => $11)) RETURNING id`,
        [
          idempotencyKey,
          input.budgetPaise,
          input.slots,
          campaigns.length,
          result.algorithm,
          result.optimal,
          result.totalCost,
          result.totalValue,
          result.upperBound,
          actorId,
          ALLOCATION_HOURS,
        ],
      );
      const allocationId = inserted.rows[0]!.id;
      const chosen = new Set(result.selected);
      const picked = campaigns.filter((c) => chosen.has(c.id)).sort((a, b) => b.expectedValuePaise - a.expectedValuePaise);
      await tx.query(
        'INSERT INTO promotion.allocation_items (allocation_id, campaign_id, position, cost_paise) SELECT $1, * FROM unnest($2::uuid[], $3::int[], $4::bigint[])',
        [allocationId, picked.map((c) => c.id), picked.map((_, i) => i + 1), picked.map((c) => c.costPaise)],
      );
      await tx.query('UPDATE promotion.campaigns SET spent_paise = spent_paise + cost_paise WHERE id = ANY($1::uuid[])', [picked.map((c) => c.id)]);
      await audit(tx, actorId, 'promotion.allocated', allocationId, { budgetPaise: input.budgetPaise, slots: input.slots, selected: picked.length });
      await publish(tx, 'promotion.allocated.v1', { allocationId, campaigns: picked.length });
      return allocationId;
    });
    return (await this.summary('a.id = $1', [id]))!;
  }

  latest(): Promise<AllocationSummary | null> {
    return this.summary('true', []);
  }

  private async summary(where: string, params: unknown[]): Promise<AllocationSummary | null> {
    const [a] = await this.db.query<AllocationSummary>(
      `SELECT a.id, a.budget_paise AS "budgetPaise", a.slots, a.candidates, a.algorithm, a.optimal, a.total_cost_paise AS "totalCostPaise",
              a.total_value_paise AS "totalValuePaise", a.upper_bound_paise AS "upperBoundPaise", a.created_at AS "createdAt", a.expires_at AS "expiresAt",
              coalesce((SELECT json_agg(json_build_object('campaignId', c.id, 'merchantName', c.merchant_name, 'productName', c.product_name, 'costPaise', i.cost_paise,
                'expectedValuePaise', c.expected_value_paise) ORDER BY i.position) FROM promotion.allocation_items i JOIN promotion.campaigns c ON c.id = i.campaign_id WHERE i.allocation_id = a.id), '[]') AS campaigns
       FROM promotion.allocations a WHERE ${where} ORDER BY a.created_at DESC LIMIT 1`,
      params,
    );
    return a ?? null;
  }

  /** Products to sponsor now: the newest unexpired allocation, minus campaigns paused since. */
  placements(): Promise<{ campaignId: string; productId: string; merchantId: string; category: string }[]> {
    return this.db.query(
      `SELECT c.id AS "campaignId", c.product_id AS "productId", c.merchant_id AS "merchantId", c.category
       FROM promotion.allocation_items i JOIN promotion.campaigns c ON c.id = i.campaign_id
       WHERE i.allocation_id = (SELECT id FROM promotion.allocations ORDER BY created_at DESC LIMIT 1)
         AND (SELECT expires_at FROM promotion.allocations ORDER BY created_at DESC LIMIT 1) > now()
         AND c.status = 'active' AND c.ends_at > now() ORDER BY i.position`,
    );
  }
}
