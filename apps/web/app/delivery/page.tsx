'use client';
import { useState } from 'react';
import { ErrorNote, Gate, Status } from '@/components/ui';
import { api, distance, when } from '@/lib/api';
import { useApi, useApp } from '@/lib/state';

interface Delivery {
  id: string;
  orderNumber: number;
  status: string;
  ready: boolean;
  pickupName: string;
  dropAddress: string;
  distanceMeters: number | null;
  createdAt: string;
}
interface Dashboard {
  partner: { available: boolean; activeDeliveryId: string | null } | null;
  deliveries: Delivery[];
}

export default function Page() {
  return (
    <>
      <h1>Deliveries</h1>
      <Gate role="partner">
        <Deliveries />
      </Gate>
    </>
  );
}
function Deliveries() {
  const { place, toast } = useApp();
  const { data, error, reload } = useApi<Dashboard>('/delivery', 4000);
  const [busy, setBusy] = useState(false);
  const act = async (path: string, method: string, body: object, done: string) => {
    setBusy(true);
    await api(path, { method, body }).then(
      () => toast(done),
      (e: Error) => toast(e.message),
    );
    setBusy(false);
    reload();
  };
  if (error && !data) return <ErrorNote error={error} retry={reload} />;
  if (!data) return <div className="skeleton" style={{ height: 220 }} />;
  const online = data.partner?.available ?? false;
  const active = data.deliveries.find((d) => d.status === 'assigned' || d.status === 'picked_up');
  const past = data.deliveries.filter((d) => d !== active);
  return (
    <>
      <section className="card row between wrap">
        <div>
          <h2>{online ? 'You are online' : 'You are offline'}</h2>
          <p className="muted">{online ? `Receiving orders around your last shared location.` : `Go online to receive orders near ${place.label}.`}</p>
        </div>
        <div className="row">
          {online && (
            <button
              className="btn plain"
              disabled={busy}
              onClick={() => act('/delivery/availability', 'PUT', { available: true, lat: place.lat, lng: place.lng }, `Location set to ${place.label}`)}
            >
              Move to {place.label}
            </button>
          )}
          <button
            className={online ? 'btn plain' : 'btn'}
            disabled={busy}
            onClick={() =>
              act('/delivery/availability', 'PUT', { available: !online, lat: place.lat, lng: place.lng }, online ? 'You are offline' : 'You are online')
            }
          >
            {online ? 'Go offline' : 'Go online'}
          </button>
        </div>
      </section>
      {active ? (
        <section className="card stack">
          <div className="row between">
            <h2>Order {active.orderNumber}</h2>
            <Status s={active.status} />
          </div>
          <p>
            <b>Pick up</b> from {active.pickupName}
            {active.distanceMeters !== null && `, ${distance(active.distanceMeters)} from you`}
          </p>
          <p>
            <b>Deliver</b> to {active.dropAddress}
          </p>
          {active.status === 'assigned' ? (
            <div className="stack" style={{ gap: 8 }}>
              <div>
                <button
                  className="btn"
                  disabled={busy || !active.ready}
                  onClick={() => act(`/delivery/${active.id}/status`, 'POST', { status: 'picked_up' }, 'Marked as picked up')}
                >
                  Mark as picked up
                </button>
              </div>
              {!active.ready && <p className="small muted">Waiting for the store to accept this order.</p>}
            </div>
          ) : (
            <div>
              <button
                className="btn"
                disabled={busy}
                onClick={() => act(`/delivery/${active.id}/status`, 'POST', { status: 'delivered' }, 'Delivery complete')}
              >
                Mark as delivered
              </button>
            </div>
          )}
        </section>
      ) : (
        online && (
          <div className="card empty">
            <h2>Waiting for an order</h2>
            <p className="muted">Keep this page open. New deliveries appear on their own.</p>
          </div>
        )
      )}
      {past.length > 0 && (
        <section className="card table-wrap">
          <h2 style={{ marginBottom: 8 }}>Past deliveries</h2>
          <table>
            <tbody>
              {past.map((d) => (
                <tr key={d.id}>
                  <td>Order {d.orderNumber}</td>
                  <td>{d.pickupName}</td>
                  <td className="muted">{when(d.createdAt)}</td>
                  <td className="right">
                    <Status s={d.status} />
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
