/** NearestPlaceFinder: exact k-nearest-neighbour search over geographic points. */
export interface Point {
  lat: number;
  lng: number;
}
export interface Place extends Point {
  id: string;
}
export interface Neighbor<T extends Place> {
  place: T;
  meters: number;
}
export interface QueryOptions<T extends Place> {
  k: number;
  maxMeters?: number;
  filter?: (place: T) => boolean;
}
export interface QueryResult<T extends Place> {
  neighbors: Neighbor<T>[];
  stats: { candidates: number; cells: number; mode: 'grid' | 'scan' };
}

/** Mean earth radius; the same sphere PostGIS uses for geography with use_spheroid = false. */
export const EARTH_RADIUS_M = 6371008.7714;
const RAD = Math.PI / 180;

export function assertPoint(p: Point): void {
  if (!(p.lat >= -90 && p.lat <= 90 && p.lng >= -180 && p.lng <= 180)) throw new RangeError(`invalid coordinates ${p.lat},${p.lng}`);
}

export function haversineMeters(a: Point, b: Point): number {
  const dLat = Math.sin(((b.lat - a.lat) * RAD) / 2);
  const dLng = Math.sin(((b.lng - a.lng) * RAD) / 2);
  const h = dLat * dLat + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * dLng * dLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const before = <T extends Place>(a: Neighbor<T>, b: Neighbor<T>) => (a.meters !== b.meters ? a.meters < b.meters : a.place.id < b.place.id);

/** Bounded, sorted result list. Insertion is O(k), which beats a heap at the small k used here. */
class TopK<T extends Place> {
  readonly items: Neighbor<T>[] = [];
  constructor(
    private readonly k: number,
    private readonly maxMeters: number,
  ) {}
  get radius() {
    return this.items.length < this.k ? this.maxMeters : Math.min(this.maxMeters, this.items[this.k - 1]!.meters);
  }
  offer(place: T, meters: number) {
    if (meters > this.maxMeters) return;
    const n = { place, meters };
    if (this.items.length === this.k) {
      if (!before(n, this.items[this.k - 1]!)) return;
      this.items.pop();
    }
    let i = this.items.length;
    this.items.push(n);
    while (i > 0 && before(n, this.items[i - 1]!)) {
      this.items[i] = this.items[i - 1]!;
      i--;
    }
    this.items[i] = n;
  }
}

function checkQuery(q: Point, o: { k: number; maxMeters?: number }) {
  assertPoint(q);
  if (!Number.isInteger(o.k) || o.k < 1) throw new RangeError('k must be a positive integer');
  if (o.maxMeters !== undefined && !(o.maxMeters >= 0)) throw new RangeError('maxMeters must be non-negative');
}

/** Baseline and correctness oracle: O(n) per query. */
export function linearNearest<T extends Place>(places: Iterable<T>, q: Point, o: QueryOptions<T>): QueryResult<T> {
  checkQuery(q, o);
  const top = new TopK<T>(o.k, o.maxMeters ?? Infinity);
  let candidates = 0;
  for (const p of places) {
    if (o.filter && !o.filter(p)) continue;
    candidates++;
    top.offer(p, haversineMeters(q, p));
  }
  return { neighbors: top.items, stats: { candidates, cells: 0, mode: 'scan' } };
}

/**
 * Uniform latitude/longitude grid with exact ring expansion.
 *
 * After rings 0..r are visited, every unvisited point lies outside the visited lat/lng rectangle.
 * The search stops only when the minimum great-circle distance to leave that rectangle exceeds the
 * current kth-nearest distance, so results are exact, including across the antimeridian and at the
 * poles. Very sparse searches switch to a scan once rings cost more than visiting every point.
 */
export class GridIndex<T extends Place> {
  private readonly cells = new Map<number, Map<string, T>>();
  private readonly byId = new Map<string, T>();
  private readonly rows: number;
  private readonly cols: number;
  private readonly dLat: number;
  private readonly dLng: number;

  /** @param cellDegrees requested cell edge; rounded so cells tile the globe exactly. */
  constructor(cellDegrees = 0.01) {
    if (!(cellDegrees >= 0.0001 && cellDegrees <= 90)) throw new RangeError('cellDegrees must be in [0.0001, 90]');
    this.rows = Math.ceil(180 / cellDegrees);
    this.cols = Math.ceil(360 / cellDegrees);
    this.dLat = 180 / this.rows;
    this.dLng = 360 / this.cols;
  }

  /** Builds an index with cells sized for about two points each over the data's bounding box. */
  static from<T extends Place>(places: readonly T[], cellDegrees?: number): GridIndex<T> {
    let size = cellDegrees;
    if (size === undefined) {
      let [s, n, w, e] = [90, -90, 180, -180];
      for (const p of places) {
        s = Math.min(s, p.lat);
        n = Math.max(n, p.lat);
        w = Math.min(w, p.lng);
        e = Math.max(e, p.lng);
      }
      const area = Math.max(1e-6, n - s) * Math.max(1e-6, e - w);
      size = places.length < 2 ? 0.01 : Math.min(5, Math.max(0.001, Math.sqrt((2 * area) / places.length)));
    }
    const index = new GridIndex<T>(size);
    for (const p of places) index.upsert(p);
    return index;
  }

  get size() {
    return this.byId.size;
  }
  get cellDegrees() {
    return this.dLat;
  }
  values(): IterableIterator<T> {
    return this.byId.values();
  }

  upsert(place: T): void {
    assertPoint(place);
    this.remove(place.id);
    this.byId.set(place.id, place);
    const key = this.key(place);
    const cell = this.cells.get(key);
    if (cell) cell.set(place.id, place);
    else this.cells.set(key, new Map([[place.id, place]]));
  }

  remove(id: string): boolean {
    const old = this.byId.get(id);
    if (!old) return false;
    this.byId.delete(id);
    const key = this.key(old);
    const cell = this.cells.get(key)!;
    cell.delete(id);
    if (cell.size === 0) this.cells.delete(key);
    return true;
  }

  nearest(q: Point, o: QueryOptions<T>): QueryResult<T> {
    checkQuery(q, o);
    const top = new TopK<T>(o.k, o.maxMeters ?? Infinity);
    const row = this.row(q.lat);
    const col = this.col(q.lng);
    let candidates = 0;
    let visited = 0;
    const visit = (r: number, c: number) => {
      visited++;
      const cell = this.cells.get(r * this.cols + c);
      if (!cell) return;
      for (const p of cell.values()) {
        if (o.filter && !o.filter(p)) continue;
        candidates++;
        top.offer(p, haversineMeters(q, p));
      }
    };
    for (let ring = 0; ; ring++) {
      const full = 2 * ring + 1 >= this.cols; // every column is covered
      // A ring costs map lookups even when empty; past this point a scan is cheaper and equally exact.
      if (visited + 8 * ring > 64 + this.byId.size) {
        const scan = linearNearest(this.byId.values(), q, o);
        return { neighbors: scan.neighbors, stats: { candidates: candidates + scan.stats.candidates, cells: visited, mode: 'scan' } };
      }
      const cLo = full ? 0 : col - ring;
      const cHi = full ? this.cols - 1 : col + ring;
      const wrap = (c: number) => ((c % this.cols) + this.cols) % this.cols;
      const firstFull = full && 2 * (ring - 1) + 1 < this.cols;
      for (let r = Math.max(0, row - ring); r <= Math.min(this.rows - 1, row + ring); r++) {
        if (Math.abs(r - row) === ring) for (let c = cLo; c <= cHi; c++) visit(r, wrap(c));
        else if (!full) {
          visit(r, wrap(cLo));
          visit(r, wrap(cHi));
        } else if (firstFull) {
          // Columns not reached by the previous ring; at most two of them.
          for (let c = col + ring; c < col - ring + 1 + this.cols; c++) visit(r, wrap(c));
        }
      }
      const reach = this.minExitDistance(q, row, ring, full);
      if (reach === Infinity || reach > top.radius) break;
    }
    return { neighbors: top.items, stats: { candidates, cells: visited, mode: 'grid' } };
  }

  /** Smallest great-circle distance from q to any point outside the visited rectangle. */
  private minExitDistance(q: Point, row: number, ring: number, allColumns: boolean): number {
    const south = row - ring <= 0 ? Infinity : q.lat - (-90 + (row - ring) * this.dLat);
    const north = row + ring >= this.rows - 1 ? Infinity : -90 + (row + ring + 1) * this.dLat - q.lat;
    let exit = Math.min(south, north) * RAD;
    if (!allColumns) {
      const offset = q.lng + 180 - this.col(q.lng) * this.dLng;
      const dLng = Math.min(offset, this.dLng - offset) + ring * this.dLng;
      // Distance to a meridian: via the pole when it is at least 90 degrees away.
      const phi = Math.abs(q.lat) * RAD;
      exit = Math.min(exit, dLng >= 90 ? Math.PI / 2 - phi : Math.asin(Math.sin(dLng * RAD) * Math.cos(phi)));
    }
    // Shave one part in 1e9 so rounding can never stop the search early.
    return exit === Infinity ? Infinity : Math.max(0, exit) * EARTH_RADIUS_M * (1 - 1e-9) - 1e-6;
  }

  private row(lat: number) {
    return Math.min(this.rows - 1, Math.floor((lat + 90) / this.dLat));
  }
  private col(lng: number) {
    return Math.min(this.cols - 1, Math.floor((lng + 180) / this.dLng)) % this.cols;
  }
  private key(p: Point) {
    return this.row(p.lat) * this.cols + this.col(p.lng);
  }
}
