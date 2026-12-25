'use client';
import { Minus, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ApiError, api, money, newKey, type ProductDetail } from '@/lib/api';
import { useApp } from '@/lib/state';

export default function CartPage() {
  const { cart, setQuantity, setCart, user, place, toast, ready } = useApp();
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // One key per distinct order attempt: retrying the same cart cannot create a second order.
  const attempt = useRef<{ body: string; key: string }>(undefined);
  const total = cart.lines.reduce((s, l) => s + l.pricePaise * l.quantity, 0);

  if (!ready) return <div className="skeleton" style={{ height: 260 }} />;
  if (!cart.store)
    return (
      <div className="card empty">
        <h1>Your cart is empty</h1>
        <p className="muted">Add something from a store near you.</p>
        <Link className="btn" href="/">
          Start shopping
        </Link>
      </div>
    );
  const store = cart.store;

  /** Re-reads live prices and stock after the server refuses the order. */
  const refresh = async () => {
    const lines = await Promise.all(
      cart.lines.map(async (l) => {
        const p = await api<ProductDetail>(`/products/${l.productId}?lat=${place.lat}&lng=${place.lng}`);
        const o = p.offers.find((x) => x.id === l.offerId);
        return o ? [{ ...l, pricePaise: o.pricePaise, stock: o.stock, quantity: Math.min(l.quantity, o.stock) }] : [];
      }),
    );
    setCart({ store, lines: lines.flat() });
  };
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const body = {
      merchantId: store.id,
      items: cart.lines.map(({ offerId, quantity }) => ({ offerId, quantity })),
      address: String(new FormData(e.currentTarget).get('address')),
      lat: place.lat,
      lng: place.lng,
      expectedTotalPaise: total,
    };
    const text = JSON.stringify(body);
    if (attempt.current?.body !== text) attempt.current = { body: text, key: newKey() };
    setBusy(true);
    setError(undefined);
    try {
      const o = await api<{ id: string }>('/orders', { method: 'POST', body, key: attempt.current.key });
      setCart({ store: null, lines: [] });
      toast('Order placed');
      router.push(`/orders/${o.id}`);
    } catch (err) {
      const e2 = err as ApiError;
      if (e2.code === 'price_changed' || e2.code === 'items_unavailable') {
        await refresh().catch(() => {});
        setError(`${e2.message}. We updated your cart; please review it and order again.`);
      } else setError(e2.message);
      setBusy(false);
    }
  };
  return (
    <>
      <h1>Your cart</h1>
      {error && (
        <p className="notice bad" role="alert">
          {error}
        </p>
      )}
      <div className="split">
        <section className="card">
          <p className="muted" style={{ marginBottom: 16 }}>
            From <b style={{ color: 'var(--ink)' }}>{store.name}</b>, {store.area}
          </p>
          <ul className="lines">
            {cart.lines.map((l) => (
              <li key={l.offerId}>
                <div>
                  <Link href={`/products/${l.productId}`}>
                    <h3>{l.name}</h3>
                  </Link>
                  <p className="small muted num">{money(l.pricePaise)} each</p>
                </div>
                <div className="qty">
                  <button className="icon-btn" aria-label={`Remove one ${l.name}`} onClick={() => setQuantity(l.offerId, l.quantity - 1)}>
                    <Minus size={16} />
                  </button>
                  <span className="num" aria-label="Quantity">
                    {l.quantity}
                  </span>
                  <button
                    className="icon-btn"
                    aria-label={`Add one ${l.name}`}
                    disabled={l.quantity >= Math.min(l.stock, 20)}
                    onClick={() => setQuantity(l.offerId, l.quantity + 1)}
                  >
                    <Plus size={16} />
                  </button>
                </div>
                <span className="price num">{money(l.pricePaise * l.quantity)}</span>
              </li>
            ))}
          </ul>
        </section>
        <form className="card stack" onSubmit={submit}>
          <div className="row between">
            <h2>Total</h2>
            <span className="price num">{money(total)}</span>
          </div>
          {user?.role === 'customer' ? (
            <>
              <label className="field">
                Delivery address in {place.label}
                <textarea name="address" required maxLength={300} rows={3} autoComplete="street-address" placeholder="Flat, building and street" />
              </label>
              <p className="small muted">Pay in cash when your order arrives.</p>
              <button className="btn" disabled={busy}>
                {busy ? 'Placing order…' : 'Place order'}
              </button>
            </>
          ) : user ? (
            <p className="muted">Sign in with a customer account to order.</p>
          ) : (
            <Link className="btn" href="/signin?next=/cart">
              Sign in to order
            </Link>
          )}
        </form>
      </div>
    </>
  );
}
