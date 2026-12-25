# NearestPlaceFinder

Finds the k places nearest to a point, exactly. Used for stores near a customer and delivery partners near a store.

## Use

```ts
const index = GridIndex.from(places); // places: { id, lat, lng }
index.nearest({ lat, lng }, { k: 10, maxMeters: 8_000, filter: (p) => p.free });
index.upsert(place);
index.remove(id);
```

Invalid coordinates throw `RangeError`. Distances are great-circle metres on a sphere.

## How it works

Places are stored in latitude/longitude cells. A search visits the cell containing the point, then rings around it, keeping the k best so far.

**It does not stop when it has k results.** It stops when the smallest possible distance to any unvisited cell is greater than the k-th best distance. That bound allows for longitude shrinking toward the poles and for wrapping at 180°. When rings would cost more than looking at everything, it scans instead.

The automatic cell size comes from the extent and number of places.

## Alternatives

| Approach | Trade-off |
|---|---|
| Linear scan | Simplest, and faster for a few dozen places; kept as oracle and fallback |
| k-d tree | Fast queries, but rebalancing is awkward for partners who move |
| Geohash or H3 | Good for sharding; exact results still need the same neighbour logic |
| PostGIS | Used as the fallback for stores and as an oracle in tests; costs a round trip |

## Complexity

With evenly spread places a query looks at a roughly constant number of cells. In the worst case, all places in one cell or a sparse index, it is O(n). Updates are O(1) on average.

## Correctness

Results equal a linear scan over six distributions, including the poles, the antimeridian, duplicates and empty regions, and equal PostGIS's spherical distances on local and worldwide data.

## Results

<!-- results:nearest-place-finder -->
**K = 10, results verified identical**

| distribution | places | grid µs p50 | grid µs p99 | scan µs p50 | speedup | distance checks | index MB |
|---|---|---|---|---|---|---|---|
| uniform city | 25 | 4.2 | 13.5 | 3 | 0.7x | 20 | 0.02 |
| uniform city | 1,000 | 6.8 | 27.3 | 90.4 | 13.3x | 36 | 0.08 |
| uniform city | 10,000 | 14.4 | 52.7 | 619.7 | 43x | 41 | 1.45 |
| uniform city | 100,000 | 22.5 | 57.9 | 7,134.2 | 317.1x | 39 | 13.8 |
| clustered | 25 | 6 | 30.3 | 4.2 | 0.7x | 18 | 0 |
| clustered | 1,000 | 20.2 | 63.3 | 65.6 | 3.2x | 114 | 0.07 |
| clustered | 10,000 | 128.1 | 572 | 612.1 | 4.8x | 722 | 0.85 |
| clustered | 100,000 | 970.9 | 5,385 | 7,330.5 | 7.6x | 4,478 | 7.52 |

**Cell size sensitivity (20,000 uniform)**

| cell size ° | µs p50 |
|---|---|
| 0.001 | 51.7 |
| 0.002 | 9.2 |
| 0.005 | 7.9 |
| 0.01 | 10.4 |
| 0.05 | 33.6 |
| automatic (0.005) | 9 |

**Updates**

| move a place ns | rebuild 20,000 ms |
|---|---|
| 628 | 6.2 |

Measured 2026-12-25 on AMD Ryzen 7 7445HS w/ Radeon 740M Graphics, 12 logical CPUs, 15.3 GB, Windows_NT 10.0.26300, Node.js v24.16.0, with the project's containers running.
<!-- /results -->

- At 25 places, about today's number of stores, a linear scan is faster. Both take microseconds. The grid pays off from about a thousand places.
- Clustered data gains much less, because one cell size cannot suit both dense centres and empty outskirts.

## Limits

- Distance is in a straight line, not by road. A sphere differs from the WGS84 ellipsoid by up to about 0.5%.
- An index belongs to one process and is not safe to change during an iteration; calls are synchronous, so this cannot happen in Node.js.
- Heavily clustered cities would benefit from an adaptive structure such as a quadtree.
