# DupCheck

Answers "have we probably seen this product?" from memory, so that most genuinely new products skip a database lookup.

**It is a hint, not proof.** "Maybe" must be checked in the database, and a unique constraint decides every insert.

## Use

```ts
const screen = new ScalableBloomFilter(5_000, 0.001); // starting size, false-positive target
screen.add(productFingerprint(brand, name, category));
screen.mightContain(key); // false: this filter has not seen it. true: maybe
```

`productFingerprint` normalises case, accents, spacing and punctuation.

## How it works

A Bloom filter sets several bits per key; a lookup checks them. Positions come from two MurmurHash3 values combined (Kirsch and Mitzenmacher), so extra bits need no extra hashing.

A fixed filter exceeds its error target once it holds more keys than planned. The scalable version adds a larger layer with a stricter target when one fills, which keeps the total error under the target.

Catalogue Service builds the filter from the database at start and daily, and adds keys as products are created. Other processes may hold slightly older filters. That is safe because of the unique constraint.

## Alternatives

| Approach | Trade-off |
|---|---|
| Hash set | Exact and much faster per lookup, but keeps every key in memory |
| Fixed Bloom filter | Smaller and quicker, but needs the final size in advance |
| Cuckoo filter | Supports deletion, which is not needed because products are not deleted |
| Database only | Always correct; used for every "maybe" |

## Complexity

O(k) per operation for one layer, times the number of layers, which grows logarithmically. About 14.4 bits per key at 0.1% for one full layer.

## Correctness

Tests check that no added key is ever missed, that the measured error stays under the target after growing far past the starting size, and that fingerprints normalise as intended.

## Results

<!-- results:dup-check -->
**Target false-positive rate 0.1%**

| keys | structure | retained MB | false positive % | lookup absent ns | lookup present ns | build + insert ns |
|---|---|---|---|---|---|---|
| 10,000 | bloom, sized | 0.05 | 0.105 | 400 | 569 | 1,089 |
| 10,000 | bloom, scalable | 0.04 | 0.047 | 354 | 518 | 1,426 |
| 10,000 | hash set | 2.67 | 0 | 11 | 11 | 389 |
| 100,000 | bloom, sized | 0.18 | 0.092 | 328 | 463 | 1,287 |
| 100,000 | bloom, scalable | 0.4 | 0.082 | 725 | 809 | 1,522 |
| 100,000 | hash set | 26.08 | 0 | 11 | 11 | 641 |
| 1,000,000 | bloom, sized | 1.72 | 0.095 | 311 | 425 | 888 |
| 1,000,000 | bloom, scalable | 3.74 | 0.094 | 941 | 1,368 | 1,762 |
| 1,000,000 | hash set | 255.7 | 0 | 10 | 11 | 604 |

Measured 2026-12-25 on AMD Ryzen 7 7445HS w/ Radeon 740M Graphics, 12 logical CPUs, 15.3 GB, Windows_NT 10.0.26300, Node.js v24.16.0, with the project's containers running.
<!-- /results -->

The Bloom filter saves memory, not time: a hash set answers faster at every size tested. At today's catalogue of about 2,000 products either would do. The filter earns its place as the catalogue grows, and because what it avoids is a database round trip rather than a hash lookup.

## Limits

- Keys cannot be removed.
- Hashes are not cryptographic. Someone could craft names that collide, which costs only an extra database lookup.
- One instance belongs to one process and is not shared.
- If the filter is not ready, every key is looked up in the database.
