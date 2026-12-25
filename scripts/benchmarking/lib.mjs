import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';

export const round = (n, d = 3) => (Number.isFinite(n) ? Number(n.toFixed(d)) : null);
export const environment = () => ({
  node: process.version,
  v8: process.versions.v8,
  os: `${os.type()} ${os.release()}`,
  cpu: os.cpus()[0].model.trim(),
  logicalCpus: os.cpus().length,
  memoryGb: round(os.totalmem() / 2 ** 30, 1),
  date: new Date().toISOString(),
});

/** Times fn() `samples` times after `warmup` unrecorded runs. Returns milliseconds per operation. */
export function time(fn, { warmup = 5, samples = 30, ops = 1 } = {}) {
  for (let i = 0; i < warmup; i++) fn();
  const t = [];
  for (let i = 0; i < samples; i++) {
    const s = performance.now();
    fn();
    t.push((performance.now() - s) / ops);
  }
  return summarize(t);
}
export function summarize(t) {
  t.sort((a, b) => a - b);
  const q = (p) => t[Math.min(t.length - 1, Math.ceil(p * t.length) - 1)];
  return { samples: t.length, median: q(0.5), p95: q(0.95), p99: t.length >= 100 ? q(0.99) : null };
}
/** Retained heap plus external memory after building something. Needs --expose-gc. */
export function retained(build) {
  const used = () => {
    globalThis.gc();
    globalThis.gc();
    const m = process.memoryUsage();
    return m.heapUsed + m.arrayBuffers;
  };
  const before = used();
  const value = build();
  const bytes = used() - before;
  return { bytes, value };
}
export function report(name, sections) {
  mkdirSync('benchmarks/results', { recursive: true });
  writeFileSync(`benchmarks/results/${name}.json`, `${JSON.stringify({ name, environment: environment(), sections }, null, 1)}\n`);
  for (const s of sections) {
    console.log(`\n### ${name}: ${s.title}`);
    console.table(s.rows);
  }
}
export function assertThat(ok, what) {
  if (!ok) throw new Error(`benchmark aborted, incorrect result: ${what}`);
}
