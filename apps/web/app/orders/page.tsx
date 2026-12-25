'use client';
import Link from 'next/link';
import { ErrorNote, Gate, Status } from '@/components/ui';
import { money, when, type Order } from '@/lib/api';
import { useApi } from '@/lib/state';

export default function Page() {
  return (
    <>
      <h1>Your orders</h1>
      <Gate role="customer">
        <Orders />
      </Gate>
    </>
  );
}
function Orders() {
  const { data, error, reload } = useApi<{ orders: Order[] }>('/orders', 10_000);
  if (error && !data) return <ErrorNote error={error} retry={reload} />;
  if (!data) return <div className="skeleton" style={{ height: 220 }} />;
  if (data.orders.length === 0)
    return (
      <div className="card empty">
        <h2>No orders yet</h2>
        <p className="muted">Your orders will appear here.</p>
        <Link className="btn" href="/">
          Start shopping
        </Link>
      </div>
    );
  return (
    <ul className="stack">
      {data.orders.map((o) => (
        <li key={o.id}>
          <Link href={`/orders/${o.id}`} className="card row between wrap">
            <div>
              <h3>{o.merchantName}</h3>
              <p className="small muted">
                Order {o.number}, {when(o.createdAt)}
              </p>
              <p className="small">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
            </div>
            <div className="row">
              <Status s={o.status} />
              <span className="price num">{money(o.totalPaise)}</span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
