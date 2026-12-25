'use client';
import { X } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi, useApp } from '@/lib/state';

interface Component {
  component: string;
  operations: number;
  p50Ms: number;
  p95Ms: number;
  samples: number;
  last: { algorithm: string; ms: number; workload: number; at: string; detail?: Record<string, unknown> };
}
interface Diagnostics {
  components: Component[];
  process: { instance: string; heapUsedMb: number; rssMb: number; uptimeSeconds: number };
  productCache: { policy: string; hits: number; misses: number; hitRate: number | null };
  duplicateScreen: { keys: number; bytes: number; layers: number; targetFalsePositiveRate: number };
  dependencies: Record<string, string | number>;
}
interface Comparison {
  workload: string;
  source: 'live' | 'generated';
  rows: { name: string; selected?: boolean; values: Record<string, number | string | null> }[];
  check: { description: string; passed: boolean } | null;
}
const TESTS = [
  ['search', 'Search'],
  ['nearest', 'Nearest stores'],
  ['cache', 'Cache policy'],
  ['adpack', 'Ad allocation'],
  ['dupcheck', 'Duplicate check'],
  ['rate', 'Rate limiting'],
] as const;

/** A missing measurement is shown as "not measured", never as zero. */
const show = (v: unknown) =>
  v === null || v === undefined ? 'not measured' : typeof v === 'number' ? v.toLocaleString('en-IN', { maximumFractionDigits: v < 1 ? 4 : 2 }) : String(v);

export function DevPanel() {
  const { devPanel } = useApp();
  const [open, setOpen] = useState(false);
  if (!devPanel) return null;
  return open ? (
    <Drawer close={() => setOpen(false)} />
  ) : (
    <button className="dev-toggle" onClick={() => setOpen(true)} aria-label="Open developer diagnostics">
      DEV
    </button>
  );
}

function Drawer({ close }: { close: () => void }) {
  const { data, error } = useApi<Diagnostics>('/dev/diagnostics', 3000);
  const [result, setResult] = useState<Comparison | { error: string }>();
  const [running, setRunning] = useState<string>();
  const run = async (component: string) => {
    setRunning(component);
    setResult(await api<Comparison>('/dev/compare', { method: 'POST', body: { component } }).catch((e: Error) => ({ error: e.message })));
    setRunning(undefined);
  };
  return (
    <aside className="drawer" aria-label="Developer diagnostics">
      <div className="row between">
        <h2>Diagnostics</h2>
        <button className="icon-btn" onClick={close} aria-label="Close diagnostics">
          <X size={18} />
        </button>
      </div>
      {error && <p className="notice bad">{error.message}</p>}
      <section className="stack">
        <h3>Run a comparison</h3>
        <div className="row wrap">
          {TESTS.map(([id, name]) => (
            <button key={id} className="btn plain slim" disabled={running !== undefined} onClick={() => run(id)}>
              {running === id ? 'Running…' : name}
            </button>
          ))}
        </div>
        {result &&
          ('error' in result ? (
            <p className="notice bad">{result.error}</p>
          ) : (
            <div className="stack">
              <p className="muted small">
                {result.workload}. {result.source === 'live' ? 'Live application data.' : 'Generated input, measured just now.'}
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Approach</th>
                      {Object.keys(result.rows[0]!.values).map((k) => (
                        <th key={k} className="right">
                          {k}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((r) => (
                      <tr key={r.name} className={r.selected ? 'chosen' : ''}>
                        <td>
                          {r.name}
                          {r.selected && ' (in use)'}
                        </td>
                        {Object.entries(r.values).map(([k, v]) => (
                          <td key={k} className="right num">
                            {show(v)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {result.check && (
                <p className={`notice ${result.check.passed ? '' : 'bad'}`}>
                  {result.check.passed ? 'Passed' : 'Failed'}: {result.check.description}
                </p>
              )}
            </div>
          ))}
      </section>
      {data && (
        <>
          <section className="stack">
            <h3>Recent operations</h3>
            <p className="muted small">Measured in API process {data.process.instance}. With several processes, each reports its own.</p>
            {data.components.length === 0 && <p className="muted">Nothing measured since the API started.</p>}
            {data.components.map((c) => (
              <div key={c.component} className="card" style={{ padding: 12 }}>
                <div className="row between">
                  <b>{c.component}</b>
                  <span className="muted small">{c.last.algorithm}</span>
                </div>
                <p className="num small">
                  last {show(c.last.ms)} ms, median {show(c.p50Ms)}, p95 {show(c.p95Ms)} over {c.samples} samples; {show(c.operations)} operations, workload{' '}
                  {show(c.last.workload)}
                </p>
                {c.last.detail && (
                  <p className="muted small num">
                    {Object.entries(c.last.detail)
                      .map(([k, v]) => `${k} ${show(v)}`)
                      .join(', ')}
                  </p>
                )}
              </div>
            ))}
          </section>
          <section className="stack">
            <h3>System</h3>
            <table>
              <tbody>
                <tr>
                  <td>API memory</td>
                  <td className="right num">
                    {show(data.process.rssMb)} MB resident, {show(data.process.heapUsedMb)} MB heap
                  </td>
                </tr>
                <tr>
                  <td>Product cache ({data.productCache.policy.toUpperCase()})</td>
                  <td className="right num">
                    {data.productCache.hitRate === null
                      ? 'not measured'
                      : `${show(data.productCache.hitRate * 100)}% hits, ${show(data.productCache.hits)} / ${show(data.productCache.misses)} misses`}
                  </td>
                </tr>
                <tr>
                  <td>Duplicate screen</td>
                  <td className="right num">
                    {show(data.duplicateScreen.keys)} keys, {show(data.duplicateScreen.bytes / 1024)} KB
                  </td>
                </tr>
                {Object.entries(data.dependencies).map(([k, v]) => (
                  <tr key={k}>
                    <td>{k}</td>
                    <td className="right num">{show(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </aside>
  );
}
