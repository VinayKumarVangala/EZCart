'use client';
import { useState } from 'react';
import { ErrorNote, Gate, Status, fieldErrors } from '@/components/ui';
import { ApiError, api, money, newKey, when, type Campaign, type Order } from '@/lib/api';
import { PLACES, useApi, useApp } from '@/lib/state';

interface Store {
  id: string;
  name: string;
  area: string;
  lat: number;
  lng: number;
  status: string;
}
interface Offer {
  id: string;
  name: string;
  brand: string;
  category: string;
  pricePaise: number;
  stock: number;
  active: boolean;
  total: number;
}
const TABS = ['Orders', 'Products', 'Add products', 'Promotions', 'Store'] as const;
const paise = (rupees: FormDataEntryValue | string | null | undefined) => Math.round(Number(rupees) * 100);

export default function Page() {
  return (
    <Gate role="merchant">
      <Merchant />
    </Gate>
  );
}
function Merchant() {
  const { data, error, reload } = useApi<{ store: Store | null }>('/merchant/store');
  const [tab, setTab] = useState<(typeof TABS)[number]>('Orders');
  if (error) return <ErrorNote error={error} retry={reload} />;
  if (!data) return <div className="skeleton" style={{ height: 260 }} />;
  if (!data.store)
    return (
      <>
        <h1>Set up your store</h1>
        <StoreForm store={null} saved={reload} />
      </>
    );
  return (
    <>
      <div className="row between wrap">
        <h1>{data.store.name}</h1>
        <Status s={data.store.status} />
      </div>
      {data.store.status === 'pending' && (
        <p className="notice">Your store is awaiting approval. You can add products now; customers will see them once you are approved.</p>
      )}
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={t === tab} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab === 'Orders' && <Orders />}
      {tab === 'Products' && <Products />}
      {tab === 'Add products' && <Ingest />}
      {tab === 'Promotions' && <Promotions />}
      {tab === 'Store' && <StoreForm store={data.store} saved={reload} />}
    </>
  );
}

function StoreForm({ store, saved }: { store: Store | null; saved: () => void }) {
  const { toast } = useApp();
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const p = PLACES.find((x) => x.label === f.get('area'));
    try {
      // An unchanged area keeps the store's exact position.
      const at = !p || (store && store.area === p.label) ? { lat: store!.lat, lng: store!.lng } : { lat: p.lat, lng: p.lng };
      await api('/merchant/store', { method: 'PUT', body: { name: f.get('name'), area: f.get('area'), ...at } });
      toast('Store saved');
      saved();
    } catch (err) {
      setError(fieldErrors(err));
    }
  };
  return (
    <form className="card stack narrow" style={{ marginInline: 0 }} onSubmit={submit}>
      {error && (
        <p className="notice bad" role="alert">
          {error}
        </p>
      )}
      <label className="field">
        Store name
        <input name="name" required maxLength={80} defaultValue={store?.name} />
      </label>
      <label className="field">
        Area
        <select name="area" defaultValue={store?.area}>
          {store && !PLACES.some((p) => p.label === store.area) && <option>{store.area}</option>}
          {PLACES.map((p) => (
            <option key={p.label}>{p.label}</option>
          ))}
        </select>
      </label>
      <button className="btn">Save store</button>
    </form>
  );
}

function Orders() {
  const { toast } = useApp();
  const { data, error, reload } = useApi<{ orders: Order[] }>('/merchant/orders', 5000);
  const decide = (id: string, action: string) =>
    api(`/merchant/orders/${id}/decision`, { method: 'POST', body: { action } })
      .then(
        () => toast(action === 'accept' ? 'Order accepted' : 'Order declined'),
        (e: Error) => toast(e.message),
      )
      .finally(reload);
  if (error && !data) return <ErrorNote error={error} retry={reload} />;
  if (!data) return <div className="skeleton" style={{ height: 200 }} />;
  if (data.orders.length === 0)
    return (
      <div className="card empty">
        <h2>No orders yet</h2>
        <p className="muted">New orders appear here automatically.</p>
      </div>
    );
  return (
    <ul className="stack">
      {data.orders.map((o) => (
        <li key={o.id} className="card row between wrap">
          <div>
            <h3>Order {o.number}</h3>
            <p className="small muted">
              {when(o.createdAt)}, {money(o.totalPaise)}
            </p>
            <p className="small">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
          </div>
          {o.status === 'placed' ? (
            <div className="row">
              <button className="btn plain" onClick={() => decide(o.id, 'reject')}>
                Decline
              </button>
              <button className="btn" onClick={() => decide(o.id, 'accept')}>
                Accept
              </button>
            </div>
          ) : (
            <Status s={o.status} />
          )}
        </li>
      ))}
    </ul>
  );
}

function Products() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, reload } = useApi<{ offers: Offer[] }>(`/merchant/offers?q=${encodeURIComponent(q)}&page=${page}`);
  const pages = Math.ceil((data?.offers[0]?.total ?? 0) / 25);
  return (
    <section className="card stack">
      <label className="field" style={{ maxWidth: 320 }}>
        Find a product
        <input
          type="search"
          maxLength={80}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
      </label>
      {error ? (
        <ErrorNote error={error} retry={reload} />
      ) : !data ? (
        <div className="skeleton" style={{ height: 300 }} />
      ) : data.offers.length === 0 ? (
        <p className="muted">No products match.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Price (₹)</th>
                <th>Stock</th>
                <th>Listed</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.offers.map((o) => (
                <OfferRow key={o.id} o={o} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="row">
          <button className="btn plain slim" disabled={page === 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span className="muted num">
            Page {page} of {pages}
          </span>
          <button className="btn plain slim" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
    </section>
  );
}
function OfferRow({ o }: { o: Offer }) {
  const { toast } = useApp();
  const [saved, setSaved] = useState({ price: String(o.pricePaise / 100), stock: String(o.stock), active: o.active });
  const [v, setV] = useState(saved);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);
  const save = () =>
    api(`/merchant/offers/${o.id}`, { method: 'PATCH', body: { pricePaise: paise(v.price), stock: Number(v.stock), active: v.active } }).then(
      () => {
        setSaved(v);
        toast('Saved');
      },
      (e) => toast(fieldErrors(e)),
    );
  return (
    <tr>
      <td>
        <b>{o.name}</b>
        <div className="small muted">{o.category}</div>
      </td>
      <td>
        <input type="number" min="1" step="0.01" aria-label={`Price of ${o.name}`} value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} />
      </td>
      <td>
        <input type="number" min="0" aria-label={`Stock of ${o.name}`} value={v.stock} onChange={(e) => setV({ ...v, stock: e.target.value })} />
      </td>
      <td>
        <input
          type="checkbox"
          style={{ width: 18, minHeight: 18 }}
          aria-label={`List ${o.name}`}
          checked={v.active}
          onChange={(e) => setV({ ...v, active: e.target.checked })}
        />
      </td>
      <td className="right">
        <button className="btn slim" disabled={!dirty} onClick={save}>
          Save
        </button>
      </td>
    </tr>
  );
}

/** Splits CSV text, honouring quoted fields. */
function parseCsv(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => [...l.matchAll(/(?:^|,)(?:\s*"((?:[^"]|"")*)"\s*|([^,]*))/g)].map((m) => (m[1]?.replaceAll('""', '"') ?? m[2] ?? '').trim()));
}
function Ingest() {
  const [text, setText] = useState('');
  const [out, setOut] = useState<{ good?: string; bad?: string }>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const rows = parseCsv(text).filter((r) => r[0]!.toLowerCase() !== 'name');
    const bad = rows.findIndex((r) => r.length !== 5 || !(Number(r[3]) > 0) || !/^\d+$/.test(r[4]!));
    if (rows.length === 0 || bad >= 0)
      return setOut({
        bad: rows.length === 0 ? 'Add at least one product.' : `Line “${rows[bad]!.join(', ')}” needs a name, brand, category, price and whole-number stock.`,
      });
    setBusy(true);
    try {
      const r = await api<{ productsCreated: number; offersCreated: number; offersUpdated: number; repeatedInRequest: number }>('/merchant/catalogue', {
        method: 'POST',
        key: newKey(),
        body: { items: rows.map(([name, brand, category, price, stock]) => ({ name, brand, category, pricePaise: paise(price), stock: Number(stock) })) },
      });
      setOut({
        good: `${r.offersCreated} added and ${r.offersUpdated} updated. ${r.productsCreated} ${r.productsCreated === 1 ? 'is' : 'are'} new to EZ Cart.${r.repeatedInRequest ? ` ${r.repeatedInRequest} repeated lines were merged.` : ''}`,
      });
      setText('');
    } catch (e) {
      setOut({ bad: fieldErrors(e as ApiError) });
    }
    setBusy(false);
  };
  return (
    <section className="card stack">
      <div>
        <h2>Add or update products</h2>
        <p className="muted">One product per line: name, brand, category, price in rupees, stock. A product you already sell is updated. Up to 500 lines.</p>
      </div>
      {out?.good && (
        <p className="notice" role="status">
          {out.good}
        </p>
      )}
      {out?.bad && (
        <p className="notice bad" role="alert">
          {out.bad}
        </p>
      )}
      <label className="field">
        Products
        <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Filter Coffee 500g, Araku, Groceries, 420, 30'} />
      </label>
      <label className="field" style={{ maxWidth: 320 }}>
        Or choose a CSV file
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) setText(f.size > 200_000 ? '' : await f.text());
            if (f && f.size > 200_000) setOut({ bad: 'Choose a file under 200 KB.' });
          }}
        />
      </label>
      <div>
        <button className="btn" disabled={busy} onClick={submit}>
          {busy ? 'Saving…' : 'Save products'}
        </button>
      </div>
    </section>
  );
}

function Promotions() {
  const { data, error, reload } = useApi<{ campaigns: Campaign[] }>('/merchant/campaigns');
  const offers = useApi<{ offers: Offer[] }>('/merchant/offers');
  const [message, setMessage] = useState<{ good?: string; bad?: string }>();
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    try {
      await api('/merchant/campaigns', {
        method: 'POST',
        body: {
          offerId: f.get('offerId'),
          costPaise: paise(f.get('cost')),
          budgetPaise: paise(f.get('budget')),
          expectedValuePaise: paise(f.get('value')),
          days: Number(f.get('days')),
        },
      });
      form.reset();
      setMessage({ good: 'Campaign sent for review.' });
      reload();
    } catch (err) {
      setMessage({ bad: fieldErrors(err) });
    }
  };
  return (
    <>
      <form className="card stack" onSubmit={submit}>
        <h2>New campaign</h2>
        {message?.good && (
          <p className="notice" role="status">
            {message.good}
          </p>
        )}
        {message?.bad && (
          <p className="notice bad" role="alert">
            {message.bad}
          </p>
        )}
        <div className="form-grid">
          <label className="field">
            Product
            <select name="offerId" required>
              {offers.data?.offers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Cost per day featured (₹)
            <input name="cost" type="number" min="1" required />
          </label>
          <label className="field">
            Total budget (₹)
            <input name="budget" type="number" min="1" required />
          </label>
          <label className="field">
            Expected sales per day (₹)
            <input name="value" type="number" min="1" required />
          </label>
          <label className="field">
            Runs for (days)
            <input name="days" type="number" min="1" max="90" defaultValue={14} required />
          </label>
          <button className="btn">Submit for review</button>
        </div>
      </form>
      {error ? (
        <ErrorNote error={error} retry={reload} />
      ) : (
        data &&
        data.campaigns.length > 0 && (
          <section className="card table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="right">Per day</th>
                  <th className="right">Spent</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.campaigns.map((c) => (
                  <tr key={c.id}>
                    <td>{c.productName}</td>
                    <td className="right num">{money(c.costPaise)}</td>
                    <td className="right num">
                      {money(c.spentPaise)} of {money(c.budgetPaise)}
                    </td>
                    <td>
                      <Status s={c.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )
      )}
    </>
  );
}
