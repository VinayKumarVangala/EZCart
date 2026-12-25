import { report, retained, round, time, assertThat } from '../../../scripts/benchmarking/lib.mjs';
import { BloomFilter, HashSetFilter, ScalableBloomFilter } from '../dist/index.js';

const rows = [];
for (const n of [10_000, 100_000, 1_000_000]) {
  // Fresh strings per run: a shared array would hide the memory a Set must keep for its keys.
  const key = (i) => `brand ${i % 997}|product model ${i} variant ${i % 13}|category ${i % 28}`;
  for (const [name, make] of [
    ['bloom, sized', () => new BloomFilter(n, 0.001)],
    ['bloom, scalable', () => new ScalableBloomFilter(5_000, 0.001)],
    ['hash set', () => new HashSetFilter()],
  ]) {
    const { bytes, value: f } = retained(() => {
      const x = make();
      for (let i = 0; i < n; i++) x.add(key(i));
      return x;
    });
    const present = Array.from({ length: 20_000 }, (_, i) => key(Math.floor((i * n) / 20_000)));
    const absent = Array.from({ length: 200_000 }, (_, i) => key(n + i));
    assertThat(
      present.every((k) => f.mightContain(k)),
      'false negative',
    );
    const wrong = absent.reduce((s, k) => s + (f.mightContain(k) ? 1 : 0), 0);
    const probes = absent.slice(0, 20_000);
    const miss = time(
      () => {
        for (const k of probes) f.mightContain(k);
      },
      { ops: probes.length },
    );
    const hit = time(
      () => {
        for (const k of present) f.mightContain(k);
      },
      { ops: present.length },
    );
    const small = Math.min(n, 100_000);
    const add = time(
      () => {
        const x = make();
        for (let i = 0; i < small; i++) x.add(key(i));
      },
      { warmup: 2, samples: 8, ops: small },
    );
    rows.push({
      keys: n,
      structure: name,
      'retained MB': round(bytes / 2 ** 20, 2),
      'false positive %': round((100 * wrong) / absent.length, 4),
      'lookup absent ns': round(miss.median * 1e6, 0),
      'lookup present ns': round(hit.median * 1e6, 0),
      'build + insert ns': round(add.median * 1e6, 0),
    });
  }
}
report('dup-check', [{ title: 'target false-positive rate 0.1%', rows }]);
