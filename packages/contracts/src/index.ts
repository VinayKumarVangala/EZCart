/** Validated API inputs and versioned event payloads. The only types services share. */
import { z } from 'zod';

export const ROLES = ['customer', 'merchant', 'partner', 'admin'] as const;
export type Role = (typeof ROLES)[number];
export interface Actor {
  id: string;
  name: string;
  email: string;
  role: Role;
}

const text = (max: number) => z.string().trim().min(1).max(max);
const lat = z.coerce.number().min(-90).max(90);
const lng = z.coerce.number().min(-180).max(180);
const paise = z.number().int().positive().max(1_000_000_000);
export const Uuid = z.uuid();
export const IdempotencyKey = z.string().regex(/^[\w-]{8,100}$/, 'must be 8-100 letters, digits, - or _');

export const RegisterInput = z.strictObject({
  email: z
    .email()
    .max(200)
    .transform((s) => s.toLowerCase()),
  name: text(80),
  password: z.string().min(10).max(200),
  role: z.enum(['customer', 'merchant', 'partner']).default('customer'),
});
export const LoginInput = z.strictObject({
  email: z
    .email()
    .max(200)
    .transform((s) => s.toLowerCase()),
  password: z.string().min(1).max(200),
});
export const LocationInput = z.object({ lat, lng });

export const SuggestInput = z.object({ q: z.string().trim().min(1).max(80) });
export const SearchInput = z.object({
  q: z.string().trim().max(80).default(''),
  category: z.string().trim().max(60).optional(),
  lat,
  lng,
  page: z.coerce.number().int().min(1).max(20).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(24),
});
export type SearchQuery = z.infer<typeof SearchInput>;

export const MerchantProfileInput = z.strictObject({ name: text(80), area: text(80), lat, lng });
export const IngestInput = z.strictObject({
  items: z
    .array(z.strictObject({ name: text(120), brand: text(60), category: text(60), pricePaise: paise, stock: z.number().int().min(0).max(1_000_000) }))
    .min(1)
    .max(500),
});
export type IngestItem = z.infer<typeof IngestInput>['items'][number];
export const OfferPatch = z
  .strictObject({ pricePaise: paise.optional(), stock: z.number().int().min(0).max(1_000_000).optional(), active: z.boolean().optional() })
  .refine((o) => Object.keys(o).length > 0, 'nothing to update');

export const PlaceOrderInput = z.strictObject({
  merchantId: Uuid,
  items: z
    .array(z.strictObject({ offerId: Uuid, quantity: z.number().int().min(1).max(20) }))
    .min(1)
    .max(50)
    .refine((xs) => new Set(xs.map((x) => x.offerId)).size === xs.length, 'an offer may appear once'),
  address: text(300),
  lat,
  lng,
  /** What the customer saw. The order is refused if the server-side total differs. */
  expectedTotalPaise: z.number().int().positive(),
});
export type PlaceOrder = z.infer<typeof PlaceOrderInput>;
export const OrderDecision = z.strictObject({ action: z.enum(['accept', 'reject']) });

export const PartnerInput = z.strictObject({ available: z.boolean(), lat, lng });
export const DeliveryUpdate = z.strictObject({ status: z.enum(['picked_up', 'delivered']) });

export const CampaignInput = z
  .strictObject({
    offerId: Uuid,
    costPaise: paise,
    budgetPaise: paise,
    expectedValuePaise: paise,
    days: z.number().int().min(1).max(90),
  })
  .refine((c) => c.budgetPaise >= c.costPaise, 'budget must cover at least one run');
export const CampaignReview = z.strictObject({ status: z.enum(['active', 'rejected', 'paused']) });
export const AllocateInput = z.strictObject({ budgetPaise: paise, slots: z.number().int().min(1).max(50) });
export const MerchantReview = z.strictObject({ status: z.enum(['active', 'suspended']) });
export const CompareInput = z.strictObject({ component: z.enum(['search', 'nearest', 'cache', 'adpack', 'dupcheck', 'rate']) });

// Events -----------------------------------------------------------------------------------------
const OrderSnapshot = z.object({
  orderId: Uuid,
  orderNumber: z.number().int(),
  customerId: Uuid,
  merchantId: Uuid,
  pickup: z.object({ name: z.string(), lat: z.number(), lng: z.number() }),
  drop: z.object({ address: z.string(), lat: z.number(), lng: z.number() }),
});
export const EVENTS = {
  'catalogue.changed.v1': z.object({ merchantId: Uuid, productsCreated: z.number().int(), offersChanged: z.number().int() }),
  'order.placed.v1': OrderSnapshot,
  'order.accepted.v1': OrderSnapshot,
  'order.cancelled.v1': OrderSnapshot,
  'delivery.status_changed.v1': z.object({
    deliveryId: Uuid,
    orderId: Uuid,
    partnerName: z.string().nullable(),
    status: z.enum(['assigned', 'picked_up', 'delivered']),
  }),
  'promotion.allocated.v1': z.object({ allocationId: Uuid, campaigns: z.number().int() }),
} as const;
export type EventType = keyof typeof EVENTS;
export type EventPayload<T extends EventType> = z.infer<(typeof EVENTS)[T]>;
export interface EventEnvelope<T extends EventType = EventType> {
  id: string;
  type: T;
  occurredAt: string;
  correlationId: string | null;
  payload: EventPayload<T>;
}
