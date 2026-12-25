export function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Workload = 'zipf' | 'recency' | 'scan' | 'shift' | 'loop';
export const WORKLOADS: readonly Workload[] = ['zipf', 'recency', 'scan', 'shift', 'loop'];

/** Deterministic synthetic traces. `keys` is the size of the key universe. */
export function generateTrace(kind: Workload, requests: number, keys: number, seed = 1): string[] {
  const r = mulberry32(seed);
  const cdf = new Float64Array(keys);
  let sum = 0;
  for (let i = 0; i < keys; i++) cdf[i] = sum += 1 / (i + 1) ** 0.9;
  const zipf = () => {
    const x = r() * sum;
    let lo = 0;
    let hi = keys - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid]! < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const out: string[] = [];
  for (let i = 0; i < requests; i++) {
    switch (kind) {
      case 'zipf': // stable popularity
        out.push(`k${zipf()}`);
        break;
      case 'recency': {
        // new keys keep arriving and are read soon after
        const head = Math.floor((i / requests) * keys);
        out.push(`k${Math.max(0, head - Math.floor(-Math.log(1 - r()) * keys * 0.03))}`);
        break;
      }
      case 'scan': // zipf interrupted by one-off sequential scans (crawlers, exports)
        out.push(i % 5000 < 1000 ? `scan${i}` : `k${zipf()}`);
        break;
      case 'shift': // the popular set is replaced every quarter of the trace
        out.push(`e${Math.floor((4 * i) / requests)}:${zipf()}`);
        break;
      case 'loop':
        out.push(`k${i % keys}`);
        break;
    }
  }
  return out;
}
