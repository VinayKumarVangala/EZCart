'use client';
import { Store } from 'lucide-react';
import Link from 'next/link';
import { CategoryIcon, ErrorNote, GridSkeleton, ProductGrid } from '@/components/ui';
import { distance, type Home, type SearchResult } from '@/lib/api';
import { useApi, useApp } from '@/lib/state';

export default function HomePage() {
  const { place, ready } = useApp();
  const at = `lat=${place.lat}&lng=${place.lng}`;
  const home = useApi<Home>(ready ? `/home?${at}` : null);
  const picks = useApi<SearchResult>(ready ? `/search?${at}&pageSize=12` : null);
  if (home.error) return <ErrorNote error={home.error} retry={home.reload} />;
  const d = home.data;
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1>Shops near {place.label}</h1>
        <p className="muted" style={{ minHeight: 23 }}>
          {d &&
            (d.storeCount === 0 ? 'No stores deliver here yet. Try another area.' : `${d.storeCount} ${d.storeCount === 1 ? 'store' : 'stores'} within 10 km`)}
        </p>
      </div>
      {d && d.sponsored.length > 0 && (
        <section className="stack">
          <h2>Featured</h2>
          <ProductGrid items={d.sponsored} />
        </section>
      )}
      <section className="stack">
        <h2>Categories</h2>
        <div className="cats">
          {d
            ? d.categories.map((c) => (
                <Link key={c.name} className="cat" href={`/search?category=${encodeURIComponent(c.name)}`}>
                  <CategoryIcon category={c.name} />
                  {c.name}
                </Link>
              ))
            : Array.from({ length: 28 }, (_, i) => <div key={i} className="skeleton" style={{ height: 92 }} />)}
        </div>
      </section>
      <section className="stack">
        <h2>Available nearby</h2>
        {picks.error ? (
          <ErrorNote error={picks.error} retry={picks.reload} />
        ) : picks.data ? (
          <ProductGrid items={picks.data.items.filter((p) => p.offer)} />
        ) : (
          <GridSkeleton n={12} />
        )}
      </section>
      {d && d.stores.length > 0 && (
        <section className="stack">
          <h2>Closest stores</h2>
          <ul className="stores">
            {d.stores.map((s) => (
              <li key={s.id} className="card row">
                <Store size={22} strokeWidth={1.6} aria-hidden />
                <div>
                  <h3>{s.name}</h3>
                  <p className="small muted">
                    {s.area}, {distance(s.meters)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
