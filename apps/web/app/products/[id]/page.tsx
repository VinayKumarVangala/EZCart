'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { Art, ErrorNote, useAddToCart } from '@/components/ui';
import { api, distance, money, type ProductDetail } from '@/lib/api';
import { useApi, useApp } from '@/lib/state';

export default function ProductPage() {
  const { id } = useParams<{ id: string }>();
  const { place, ready, user } = useApp();
  const addToCart = useAddToCart();
  const { data: p, error, reload } = useApi<ProductDetail>(ready ? `/products/${id}?lat=${place.lat}&lng=${place.lng}` : null);
  const customer = user?.role === 'customer';
  useEffect(() => {
    if (customer) void api(`/products/${id}/viewed`, { method: 'POST' }).catch(() => {});
  }, [id, customer]);
  if (error)
    return error.status === 404 || error.status === 400 ? (
      <div className="card empty">
        <h2>We could not find that product</h2>
        <Link className="btn" href="/">
          Go to the home page
        </Link>
      </div>
    ) : (
      <ErrorNote error={error} retry={reload} />
    );
  if (!p) return <div className="skeleton" style={{ height: 360 }} />;
  return (
    <div className="split" style={{ gridTemplateColumns: undefined }}>
      <section className="stack" style={{ order: 1 }}>
        <div>
          <p className="muted">{p.brand}</p>
          <h1>{p.name}</h1>
          <Link className="link small" href={`/search?category=${encodeURIComponent(p.category)}`}>
            {p.category}
          </Link>
        </div>
        <div className="card">
          <h2 style={{ marginBottom: 14 }}>
            {p.offers.length === 0 ? 'Not available near you' : `Sold by ${p.offers.length} nearby ${p.offers.length === 1 ? 'store' : 'stores'}`}
          </h2>
          {p.offers.length === 0 ? (
            <p className="muted">No store within 10 km of {place.label} has this in stock.</p>
          ) : (
            <ul className="lines">
              {p.offers.map((o) => (
                <li key={o.id}>
                  <div>
                    <h3>{o.store.name}</h3>
                    <p className="small muted">
                      {o.store.area}, {distance(o.store.meters)}
                      {o.stock <= 5 && `. Only ${o.stock} left`}
                    </p>
                  </div>
                  <span className="price num">{money(o.pricePaise)}</span>
                  <button className="btn" onClick={() => addToCart(p, o)} aria-label={`Add to cart from ${o.store.name}`}>
                    Add to cart
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <div style={{ borderRadius: 12, overflow: 'hidden' }}>
        <Art category={p.category} size={110} />
      </div>
    </div>
  );
}
