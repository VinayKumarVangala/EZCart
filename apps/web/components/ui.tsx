'use client';
import {
  Armchair,
  Baby,
  BookOpen,
  Camera,
  Car,
  CookingPot,
  Drill,
  Dumbbell,
  Footprints,
  Gamepad2,
  Gem,
  Guitar,
  Headphones,
  HeartPulse,
  Keyboard,
  Laptop,
  Luggage,
  Package,
  PawPrint,
  Refrigerator,
  Scissors,
  Shirt,
  ShoppingBasket,
  Smartphone,
  SprayCan,
  Sun,
  Tv,
  Watch,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ApiError, distance, money, type Card, type StoreRef } from '@/lib/api';
import { useApp } from '@/lib/state';

const ICONS: Record<string, LucideIcon> = {
  Laptops: Laptop,
  Smartphones: Smartphone,
  Audio: Headphones,
  'Home Appliances': Refrigerator,
  'Hair Care': Scissors,
  'Skin Care': Sun,
  'Personal Care': SprayCan,
  Wearables: Watch,
  Accessories: Keyboard,
  Televisions: Tv,
  Cameras: Camera,
  Gaming: Gamepad2,
  'Mens Fashion': Shirt,
  'Womens Fashion': Shirt,
  Footwear: Footprints,
  'Watches & Jewellery': Gem,
  'Kitchen & Dining': CookingPot,
  'Furniture & Decor': Armchair,
  Groceries: ShoppingBasket,
  'Fitness & Sports': Dumbbell,
  'Books & Stationery': BookOpen,
  'Baby & Kids': Baby,
  Automotive: Car,
  'Travel & Luggage': Luggage,
  'Pet Supplies': PawPrint,
  'Health & Wellness': HeartPulse,
  'Tools & Hardware': Drill,
  'Musical Instruments': Guitar,
};
export function CategoryIcon({ category, size = 28 }: { category: string; size?: number }) {
  const Icon = ICONS[category] ?? Package;
  return <Icon size={size} strokeWidth={1.5} aria-hidden />;
}
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

/** The catalogue has no photographs, so products are represented by their category. */
export function Art({ category, size, children }: { category: string; size?: number; children?: ReactNode }) {
  return (
    <div className="art" style={{ '--hue': hue(category) } as React.CSSProperties}>
      <CategoryIcon category={category} size={size ?? 58} />
      {children}
    </div>
  );
}

export function useAddToCart() {
  const { add, toast } = useApp();
  return (p: { id: string; name: string; category: string }, o: { id: string; pricePaise: number; stock: number; store: StoreRef }) => {
    const line = { offerId: o.id, productId: p.id, name: p.name, category: p.category, pricePaise: o.pricePaise, stock: o.stock };
    if (!add(o.store, line)) {
      if (!confirm(`Your cart has items from another store. Clear it and add this from ${o.store.name}?`)) return;
      add(o.store, line, true);
    }
    toast(`${p.name} added to your cart`);
  };
}

export function ProductCard({ p }: { p: Card }) {
  const addToCart = useAddToCart();
  return (
    <li className="product">
      <Link href={`/products/${p.id}`} tabIndex={-1} aria-hidden>
        <Art category={p.category}>{p.sponsored && <span className="tag">Sponsored</span>}</Art>
      </Link>
      <div className="product-body">
        <span className="small muted">{p.brand}</span>
        <Link href={`/products/${p.id}`}>{p.name}</Link>
        {p.offer && (
          <span className="small muted">
            {p.offer.store.name}, {distance(p.offer.store.meters)}
          </span>
        )}
      </div>
      <div className="product-foot">
        {p.offer ? (
          <>
            <span className="price num">{money(p.offer.pricePaise)}</span>
            <button className="btn slim" onClick={() => addToCart(p, p.offer!)} aria-label={`Add ${p.name} to cart`}>
              Add
            </button>
          </>
        ) : (
          <span className="small muted">Not available near you</span>
        )}
      </div>
    </li>
  );
}
export const ProductGrid = ({ items }: { items: Card[] }) => (
  <ul className="grid">
    {items.map((p) => (
      <ProductCard key={`${p.id}${p.sponsored ? '-ad' : ''}`} p={p} />
    ))}
  </ul>
);
export const GridSkeleton = ({ n = 8, height = 268 }: { n?: number; height?: number }) => (
  <div className="grid" aria-busy aria-label="Loading">
    {Array.from({ length: n }, (_, i) => (
      <div key={i} className="skeleton" style={{ height }} />
    ))}
  </div>
);

export function ErrorNote({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div className="notice bad row between wrap" role="alert">
      <span>{error.message}</span>
      {retry && (
        <button className="btn plain slim" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}
export function fieldErrors(e: unknown): string {
  if (e instanceof ApiError && e.code === 'invalid_request' && Array.isArray(e.details) && e.details.length > 0)
    return (e.details as { path: string; message: string }[])
      .slice(0, 3)
      .map((d) => `${d.path || 'Form'}: ${d.message}`)
      .join('. ');
  return (e as Error).message;
}
const LABELS: Record<string, string> = {
  placed: 'Order placed',
  accepted: 'Accepted',
  assigned: 'Rider assigned',
  picked_up: 'On the way',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  searching: 'Finding a rider',
  pending: 'Awaiting review',
  active: 'Active',
  rejected: 'Rejected',
  paused: 'Paused',
  suspended: 'Suspended',
};
export const label = (s: string) => LABELS[s] ?? s;
export const Status = ({ s }: { s: string }) => (
  <span
    className={`tag ${['placed', 'pending', 'searching'].includes(s) ? 'wait' : ['cancelled', 'rejected', 'paused', 'suspended'].includes(s) ? 'off' : ''}`}
    style={{ textTransform: 'none' }}
  >
    {label(s)}
  </span>
);

/** Shows children only to the given role; the API enforces the same rule independently. */
export function Gate({ role, children }: { role: string; children: ReactNode }) {
  const { ready, user } = useApp();
  if (!ready) return <div className="skeleton" style={{ height: 220 }} />;
  if (user?.role === role) return children;
  return (
    <div className="card empty">
      <h2>{user ? 'This area is for a different account type' : 'Please sign in to continue'}</h2>
      {!user && (
        <Link className="btn" href={`/signin?next=${encodeURIComponent(location.pathname)}`}>
          Sign in
        </Link>
      )}
    </div>
  );
}
