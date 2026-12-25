'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { ErrorNote, GridSkeleton, ProductGrid } from '@/components/ui';
import type { SearchResult } from '@/lib/api';
import { useApi, useApp } from '@/lib/state';

export default function Page() {
  return (
    <Suspense fallback={<GridSkeleton />}>
      <Results />
    </Suspense>
  );
}

function Results() {
  const params = useSearchParams();
  const { place, ready } = useApp();
  const q = params.get('q') ?? '';
  const category = params.get('category');
  const page = Math.max(1, Number(params.get('page')) || 1);
  const link = (over: Record<string, string | number>) =>
    `?${new URLSearchParams({ ...(q ? { q } : {}), ...(category ? { category } : {}), ...Object.fromEntries(Object.entries(over).map(([k, v]) => [k, String(v)])) })}`;
  const { data, error, reload } = useApi<SearchResult>(ready ? `/search${link({ page, lat: place.lat, lng: place.lng })}` : null);
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1>{q ? `Results for “${data?.correctedTo ?? q}”` : (category ?? 'All products')}</h1>
        <p className="muted" style={{ minHeight: 23 }}>
          {data?.correctedTo
            ? `Nothing matched “${q}” exactly, so we searched for “${data.correctedTo}”.`
            : data && data.total > 0
              ? `${data.total >= 240 ? '240+' : data.total} ${data.total === 1 ? 'product' : 'products'}, delivered to ${place.label}`
              : ''}
        </p>
      </div>
      {error ? (
        <ErrorNote error={error} retry={reload} />
      ) : !data ? (
        <GridSkeleton n={12} />
      ) : data.total === 0 ? (
        <div className="card empty">
          <h2>No products found</h2>
          <p className="muted">Check the spelling, or try a brand or a more general word.</p>
          <Link className="btn plain" href="/">
            Browse categories
          </Link>
        </div>
      ) : (
        <>
          <ProductGrid items={[...data.sponsored, ...data.items]} />
          {pages > 1 && (
            <nav className="row" style={{ justifyContent: 'center' }} aria-label="Pages">
              {page > 1 && (
                <Link className="btn plain" href={link({ page: page - 1 })}>
                  Previous
                </Link>
              )}
              <span className="muted num">
                Page {page} of {pages}
              </span>
              {page < pages && (
                <Link className="btn plain" href={link({ page: page + 1 })}>
                  Next
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </>
  );
}
