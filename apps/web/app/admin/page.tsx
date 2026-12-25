'use client';
import { useRef, useState } from 'react';
import { ErrorNote, Gate, Status, fieldErrors } from '@/components/ui';
import { api, money, newKey, when, type Campaign } from '@/lib/api';
import { useApi, useApp } from '@/lib/state';

interface Overview {
  orders: Record<string, number>;
  delivery: { searching: number; free: number };
  merchants: { id: string; name: string; area: string; status: string }[];
  campaigns: Campaign[];
  allocation: {
    budgetPaise: number;
    totalCostPaise: number;
    totalValuePaise: number;
    candidates: number;
    slots: number;
    optimal: boolean;
    expiresAt: string;
    campaigns: { campaignId: string; merchantName: string; productName: string; costPaise: number; expectedValuePaise: number }[];
  } | null;
}
const TABS = ['Overview', 'Stores', 'Campaigns'] as const;

export default function Page() {
  return (
    <>
      <h1>Administration</h1>
      <Gate role="admin">
        <Admin />
      </Gate>
    </>
  );
}
function Admin() {
  const { toast } = useApp();
  const { data, error, reload } = useApi<Overview>('/admin/overview', 10_000);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview');
  if (error && !data) return <ErrorNote error={error} retry={reload} />;
  if (!data) return <div className="skeleton" style={{ height: 300 }} />;
  const review = (kind: 'merchants' | 'campaigns', id: string, status: string) =>
    api(`/admin/${kind}/${id}/review`, { method: 'POST', body: { status } })
      .then(
        () => toast('Saved'),
        (e: Error) => toast(e.message),
      )
      .finally(reload);
  const open = (data.orders['placed'] ?? 0) + (data.orders['accepted'] ?? 0) + (data.orders['picked_up'] ?? 0);
  const waiting = {
    Stores: data.merchants.filter((m) => m.status === 'pending').length,
    Campaigns: data.campaigns.filter((c) => c.status === 'pending').length,
    Overview: 0,
  };
  return (
    <>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={t === tab} onClick={() => setTab(t)}>
            {t}
            {waiting[t] > 0 && ` (${waiting[t]} to review)`}
          </button>
        ))}
      </div>
      {tab === 'Overview' && (
        <>
          <dl className="card stats">
            {(
              [
                ['Open orders', open],
                ['Delivered', data.orders['delivered'] ?? 0],
                ['Cancelled', data.orders['cancelled'] ?? 0],
                ['Waiting for a rider', data.delivery.searching],
                ['Riders free', data.delivery.free],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="muted small">{k}</dt>
                <dd className="num">{v}</dd>
              </div>
            ))}
          </dl>
          <Allocation a={data.allocation} done={reload} />
        </>
      )}
      {tab === 'Stores' && (
        <section className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Store</th>
                <th>Area</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.merchants.map((m) => (
                <tr key={m.id}>
                  <td>
                    <b>{m.name}</b>
                  </td>
                  <td>{m.area}</td>
                  <td>
                    <Status s={m.status} />
                  </td>
                  <td className="right">
                    {m.status === 'active' ? (
                      <button
                        className="btn plain slim"
                        onClick={() => confirm(`Suspend ${m.name}? Its products will disappear from the shop.`) && review('merchants', m.id, 'suspended')}
                      >
                        Suspend
                      </button>
                    ) : (
                      <button className="btn slim" onClick={() => review('merchants', m.id, 'active')}>
                        {m.status === 'pending' ? 'Approve' : 'Reinstate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {tab === 'Campaigns' && (
        <section className="card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th className="right">Per day</th>
                <th className="right">Expected sales</th>
                <th className="right">Spent</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((c) => (
                <tr key={c.id}>
                  <td>
                    <b>{c.productName}</b>
                    <div className="small muted">{c.merchantName}</div>
                  </td>
                  <td className="right num">{money(c.costPaise)}</td>
                  <td className="right num">{money(c.expectedValuePaise)}</td>
                  <td className="right num">
                    {money(c.spentPaise)} of {money(c.budgetPaise)}
                  </td>
                  <td>
                    <Status s={c.status} />
                  </td>
                  <td>
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      {c.status === 'pending' && (
                        <button className="btn plain slim" onClick={() => review('campaigns', c.id, 'rejected')}>
                          Reject
                        </button>
                      )}
                      {c.status === 'active' ? (
                        <button className="btn plain slim" onClick={() => review('campaigns', c.id, 'paused')}>
                          Pause
                        </button>
                      ) : (
                        c.status !== 'rejected' && (
                          <button className="btn slim" onClick={() => review('campaigns', c.id, 'active')}>
                            {c.status === 'paused' ? 'Resume' : 'Approve'}
                          </button>
                        )
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
function Allocation({ a, done }: { a: Overview['allocation']; done: () => void }) {
  const { toast } = useApp();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Kept until a run succeeds, so retrying after a timeout cannot charge campaigns twice.
  const attempt = useRef<{ body: string; key: string }>(undefined);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { budgetPaise: Math.round(Number(f.get('budget')) * 100), slots: Number(f.get('slots')) };
    if (!confirm('Choose new featured products now? Selected campaigns are charged for one day.')) return;
    if (attempt.current?.body !== JSON.stringify(body)) attempt.current = { body: JSON.stringify(body), key: newKey() };
    setBusy(true);
    setError(undefined);
    try {
      await api('/admin/allocations', { method: 'POST', body, key: attempt.current.key });
      attempt.current = undefined;
      toast('Featured products updated');
      done();
    } catch (err) {
      setError(fieldErrors(err));
    }
    setBusy(false);
  };
  return (
    <section className="card stack">
      <div>
        <h2>Featured products</h2>
        <p className="muted">
          {a
            ? `${a.campaigns.length} of ${a.candidates} eligible campaigns selected, costing ${money(a.totalCostPaise)} of ${money(a.budgetPaise)}. ${new Date(a.expiresAt) > new Date() ? 'Runs until' : 'Ended'} ${when(a.expiresAt)}.`
            : 'Nothing is featured yet.'}
          {a && !a.optimal && ' This selection is good but not proven to be the best possible.'}
        </p>
      </div>
      {error && (
        <p className="notice bad" role="alert">
          {error}
        </p>
      )}
      <form className="form-grid" onSubmit={submit}>
        <label className="field">
          Daily limit (₹)
          <input name="budget" type="number" min="1" required defaultValue={25000} />
        </label>
        <label className="field">
          Places available
          <input name="slots" type="number" min="1" max="50" required defaultValue={12} />
        </label>
        <button className="btn" disabled={busy}>
          {busy ? 'Choosing…' : 'Choose featured products'}
        </button>
      </form>
      {a && a.campaigns.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Store</th>
                <th className="right">Cost</th>
                <th className="right">Expected sales</th>
              </tr>
            </thead>
            <tbody>
              {a.campaigns.map((c) => (
                <tr key={c.campaignId}>
                  <td>
                    <b>{c.productName}</b>
                  </td>
                  <td>{c.merchantName}</td>
                  <td className="right num">{money(c.costPaise)}</td>
                  <td className="right num">{money(c.expectedValuePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
