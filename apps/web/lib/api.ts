export interface User {
  id: string;
  name: string;
  email: string;
  role: 'customer' | 'merchant' | 'partner' | 'admin';
}
export interface StoreRef {
  id: string;
  name: string;
  area: string;
  meters: number;
}
export interface Card {
  id: string;
  name: string;
  brand: string;
  category: string;
  sponsored?: true;
  offer: { id: string; pricePaise: number; stock: number; store: StoreRef } | null;
}
export interface SearchResult {
  items: Card[];
  sponsored: Card[];
  total: number;
  page: number;
  pageSize: number;
  correctedTo: string | null;
}
export interface Home {
  categories: { name: string; products: number }[];
  stores: StoreRef[];
  storeCount: number;
  sponsored: Card[];
}
export interface ProductDetail {
  id: string;
  name: string;
  brand: string;
  category: string;
  offers: { id: string; pricePaise: number; stock: number; store: StoreRef }[];
}
export interface Order {
  id: string;
  number: number;
  status: string;
  merchantName: string;
  totalPaise: number;
  address: string;
  createdAt: string;
  items: { name: string; quantity: number; unitPricePaise: number }[];
  history?: { status: string; note: string | null; at: string }[];
}
export interface Campaign {
  id: string;
  merchantName: string;
  productName: string;
  costPaise: number;
  expectedValuePaise: number;
  budgetPaise: number;
  spentPaise: number;
  endsAt: string;
  status: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; key?: string; signal?: AbortSignal } = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.method && init.method !== 'GET' ? { 'x-ezcart-csrf': '1', 'content-type': 'application/json' } : {}),
        ...(init.key ? { 'idempotency-key': init.key } : {}),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: init.signal ?? AbortSignal.timeout(15_000),
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'network', 'We could not reach EZ Cart. Check your connection and try again.');
  }
  if (r.status === 204) return undefined as T;
  const body = await r.json().catch(() => null);
  if (!r.ok)
    throw new ApiError(r.status, body?.error?.code ?? 'unknown', body?.error?.message ?? 'Something went wrong. Please try again.', body?.error?.details);
  return body as T;
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const inrExact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const money = (paise: number) => (paise % 100 === 0 ? inr : inrExact).format(paise / 100);
export const distance = (m: number) => (m < 950 ? `${Math.max(50, Math.round(m / 50) * 50)} m` : `${(m / 1000).toFixed(1)} km`);
export const when = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
/** crypto.randomUUID exists only in secure contexts; this also works over plain http on a LAN. */
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
