import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BloomFilter, HashSetFilter, ScalableBloomFilter, productFingerprint } from './index.js';

const key = (i: number) => `brand ${i % 97}|product ${i}|category ${i % 13}`;

test('never reports a false negative', () => {
  for (const f of [new BloomFilter(20_000, 0.01), new ScalableBloomFilter(500, 0.01), new HashSetFilter()]) {
    for (let i = 0; i < 20_000; i++) f.add(key(i));
    for (let i = 0; i < 20_000; i++) assert.equal(f.mightContain(key(i)), true);
  }
});

test('measured false-positive rate stays near or below target', () => {
  for (const target of [0.01, 0.001]) {
    const plain = new BloomFilter(50_000, target);
    const scalable = new ScalableBloomFilter(1_000, target); // grows through several layers
    for (let i = 0; i < 50_000; i++) {
      plain.add(key(i));
      scalable.add(key(i));
    }
    const probes = 200_000;
    let a = 0;
    let b = 0;
    for (let i = 0; i < probes; i++) {
      if (plain.mightContain(key(1_000_000 + i))) a++;
      if (scalable.mightContain(key(1_000_000 + i))) b++;
    }
    assert.ok(a / probes < target * 1.3, `plain ${a / probes} vs ${target}`);
    assert.ok(b / probes < target * 1.3, `scalable ${b / probes} vs ${target}`);
    assert.ok(scalable.layerCount > 3);
  }
});

test('add reports whether the key was new', () => {
  const f = new ScalableBloomFilter(100, 0.001);
  assert.equal(f.add('x'), true);
  assert.equal(f.add('x'), false);
  assert.equal(f.size, 1);
});

test('fingerprint ignores presentation but keeps identity', () => {
  assert.equal(productFingerprint("L'Oréal", 'Hair  Serum', 'Hair Care'), productFingerprint('l oreal', 'hair-serum', 'HAIR CARE'));
  assert.notEqual(productFingerprint('LG', 'Washer 7kg', 'Home'), productFingerprint('LG', 'Washer 8kg', 'Home'));
  assert.notEqual(productFingerprint('नोकिया', 'फोन', 'x'), productFingerprint('सोनी', 'फोन', 'x'));
});

test('rejects invalid configuration', () => {
  assert.throws(() => new BloomFilter(0, 0.01), RangeError);
  assert.throws(() => new BloomFilter(10, 1), RangeError);
});
