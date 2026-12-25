/**
 * DupCheck: probabilistic pre-screening for duplicates.
 *
 * "new" is certain relative to what this filter has seen. "maybe-duplicate" is only a hint and must
 * be verified against the authoritative database, as must the final insert (unique constraint).
 */
export interface DupFilter {
  /** Adds a key. Returns false if the key was possibly present already. */
  add(key: string): boolean;
  mightContain(key: string): boolean;
  readonly size: number;
  readonly memoryBytes: number;
}

/** MurmurHash3 x86 32-bit over UTF-16 code units, which avoids allocating a UTF-8 buffer per key. */
export function murmur3(key: string, seed: number): number {
  let h = seed | 0;
  const n = key.length & ~1;
  for (let i = 0; i < n; i += 2) {
    let k = key.charCodeAt(i) | (key.charCodeAt(i + 1) << 16);
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    h ^= Math.imul(k, 0x1b873593);
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  if (key.length & 1) {
    let k = Math.imul(key.charCodeAt(n), 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    h ^= Math.imul(k, 0x1b873593);
  }
  h ^= key.length * 2;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Standard Bloom filter with Kirsch-Mitzenmacher double hashing. */
export class BloomFilter implements DupFilter {
  readonly bits: number;
  readonly hashes: number;
  private readonly words: Uint32Array;
  private count = 0;

  constructor(
    readonly capacity: number,
    readonly falsePositiveRate: number,
  ) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('capacity must be a positive integer');
    if (!(falsePositiveRate > 0 && falsePositiveRate < 1)) throw new RangeError('falsePositiveRate must be in (0, 1)');
    const m = Math.ceil((-capacity * Math.log(falsePositiveRate)) / Math.LN2 ** 2);
    if (m > 2 ** 32) throw new RangeError('filter would exceed 512 MiB');
    this.words = new Uint32Array(Math.ceil(m / 32));
    this.bits = this.words.length * 32;
    this.hashes = Math.max(1, Math.round((this.bits / capacity) * Math.LN2));
  }

  get size() {
    return this.count;
  }
  get memoryBytes() {
    return this.words.byteLength;
  }
  get full() {
    return this.count >= this.capacity;
  }

  add(key: string): boolean {
    return this.addHashed(murmur3(key, 0x9747b28c), murmur3(key, 0x5bd1e995));
  }

  mightContain(key: string): boolean {
    return this.hasHashed(murmur3(key, 0x9747b28c), murmur3(key, 0x5bd1e995));
  }

  addHashed(h1: number, h2: number): boolean {
    let fresh = false;
    const step = (h2 | 1) >>> 0;
    for (let i = 0, h = h1; i < this.hashes; i++, h += step) {
      const bit = h % this.bits;
      const w = bit >>> 5;
      const mask = 1 << (bit & 31);
      if ((this.words[w]! & mask) === 0) {
        this.words[w]! |= mask;
        fresh = true;
      }
    }
    if (fresh) this.count++;
    return fresh;
  }

  hasHashed(h1: number, h2: number): boolean {
    const step = (h2 | 1) >>> 0;
    for (let i = 0, h = h1; i < this.hashes; i++, h += step) {
      const bit = h % this.bits;
      if ((this.words[bit >>> 5]! & (1 << (bit & 31))) === 0) return false;
    }
    return true;
  }
}

/**
 * Scalable Bloom filter (Almeida et al., 2007). Adds a larger, stricter layer whenever the current
 * one fills, so the compound false-positive rate stays below the target at any size:
 * sum of p0 * r^i <= p0 / (1 - r) = target, with r = 0.5 and p0 = target / 2.
 */
export class ScalableBloomFilter implements DupFilter {
  private readonly layers: BloomFilter[] = [];

  constructor(
    private readonly initialCapacity: number,
    readonly falsePositiveRate: number,
    private readonly growth = 2,
  ) {
    this.grow();
  }

  get size() {
    return this.layers.reduce((s, l) => s + l.size, 0);
  }
  get memoryBytes() {
    return this.layers.reduce((s, l) => s + l.memoryBytes, 0);
  }
  get layerCount() {
    return this.layers.length;
  }

  add(key: string): boolean {
    const h1 = murmur3(key, 0x9747b28c);
    const h2 = murmur3(key, 0x5bd1e995);
    if (this.layers.some((l) => l.hasHashed(h1, h2))) return false;
    if (this.layers.at(-1)!.full) this.grow();
    return this.layers.at(-1)!.addHashed(h1, h2);
  }

  mightContain(key: string): boolean {
    const h1 = murmur3(key, 0x9747b28c);
    const h2 = murmur3(key, 0x5bd1e995);
    return this.layers.some((l) => l.hasHashed(h1, h2));
  }

  private grow() {
    const i = this.layers.length;
    this.layers.push(new BloomFilter(this.initialCapacity * this.growth ** i, (this.falsePositiveRate / 2) * 0.5 ** i));
  }
}

/** Exact baseline. */
export class HashSetFilter implements DupFilter {
  private readonly keys = new Set<string>();
  get size() {
    return this.keys.size;
  }
  /** Not measurable from inside the engine; benchmarks measure heap growth instead. */
  get memoryBytes() {
    return Number.NaN;
  }
  add(key: string) {
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    return true;
  }
  mightContain(key: string) {
    return this.keys.has(key);
  }
}

/** Canonical form used for product identity: case, accents, punctuation and spacing are ignored. */
export function productFingerprint(brand: string, name: string, category: string): string {
  const norm = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  return [brand, name, category].map(norm).join('|');
}
