'use client';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ErrorNote, Gate, label } from '@/components/ui';
import { api, money, when, type Order } from '@/lib/api';
import { useApi, useApp } from '@/lib/state';

export default function Page() {
  return (
    <Gate role="customer">
      <Detail />
    </Gate>
  );
}
function Detail() {
  const { id } = useParams<{ id: string }>();
  const { toast } = useApp();
  const { data: o, error, reload } = useApi<Order>(`/orders/${id}`, 4000);
  const [busy, setBusy] = useState(false);
  if (error && !o) return <ErrorNote error={error} retry={reload} />;
  if (!o) return <div className="skeleton" style={{ height: 320 }} />;
  const cancel = async () => {
    if (!confirm('Cancel this order?')) return;
    setBusy(true);
    await api(`/orders/${id}/cancel`, { method: 'POST' }).then(
      () => toast('Order cancelled'),
      (e: Error) => toast(e.message),
    );
    setBusy(false);
    reload();
  };
  return (
    <>
      <div className="row between wrap">
        <div>
          <h1>{label(o.status)}</h1>
          <p className="muted">
            Order {o.number} from {o.merchantName}
          </p>
        </div>
        {o.status === 'placed' && (
          <button className="btn plain" onClick={cancel} disabled={busy}>
            Cancel order
          </button>
        )}
      </div>
      <div className="split">
        <section className="card">
          <h2 style={{ marginBottom: 16 }}>Progress</h2>
          <ol className="timeline" aria-live="polite">
            {o.history!.map((h, i) => (
              <li key={i}>
                <b>{label(h.status)}</b>
                <p className="small muted">
                  {when(h.at)}
                  {h.note && `. ${h.note}`}
                </p>
              </li>
            ))}
          </ol>
        </section>
        <section className="card stack">
          <ul className="stack">
            {o.items.map((i) => (
              <li key={i.name} className="row between">
                <span>
                  {i.quantity} × {i.name}
                </span>
                <span className="num">{money(i.unitPricePaise * i.quantity)}</span>
              </li>
            ))}
          </ul>
          <div className="row between" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <b>Total</b>
            <span className="price num">{money(o.totalPaise)}</span>
          </div>
          <p className="small muted">Delivering to {o.address}</p>
        </section>
      </div>
    </>
  );
}
