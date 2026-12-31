import { SCALE, TILE, tileName, WALK } from "@config/streets";
import { meters, rideMinutes, walkMinutes, type Point } from "./geo";

export type How = "walk" | "ride";
export type Route = { meters: number; line: [number, number][] };
/** Minutes between two places. */
export type Times = Record<How, (from: Point, to: Point) => number>;
/** Without a street map: straight-line distance plus a quarter. */
export const ROUGH: Times = { walk: (a, b) => walkMinutes(meters(a, b) * 1.25), ride: (a, b) => rideMinutes(meters(a, b) * 1.25) };

/** How much longer a meter feels, by class of street. Class 0 is closed. */
const FEEL: Record<How, number[]> = { walk: [0, 1, 1.3], ride: [0, 1, 1.1, 1.25, 1.5, 2] };
/** A place farther than this from any street can't be routed. */
const OFF_STREET = 300;
/** Streets around the two ends that must be loaded, in meters, so a route can bend outside them. */
const MARGIN = 300;
/** Give up on routes this much longer than the straight line. It means something is missing from the map. */
const TOO_LONG = (straight: number) => straight * 4 + 1500;

const M_LAT = 111_320;
/** Side of a grid square, in grid steps: about 200 meters. */
const SQUARE = 200;
const mLon = (lat: number) => M_LAT * Math.cos((lat * Math.PI) / 180);

export type Box = { west: number; south: number; east: number; north: number };
/** The box around some places, with room to spare. */
export function boxAround(points: Point[], margin = MARGIN): Box {
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const [y, x] = [margin / M_LAT, margin / mLon(lats[0])];
  return { west: Math.min(...lons) - x, south: Math.min(...lats) - y, east: Math.max(...lons) + x, north: Math.max(...lats) + y };
}
export function tilesIn({ west, south, east, north }: Box): string[] {
  const [x0, y0] = tileName(west, south).split("_").map(Number);
  const [x1, y1] = tileName(east, north).split("_").map(Number);
  const names: string[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) names.push(`${x}_${y}`);
  return names;
}

/** One street between two corners. `line` runs from a to b, as x, y pairs on the grid. */
type Edge = { a: number; b: number; line: Int32Array; length: number; walk: number; forward: number; back: number };
export type Tile = { ax: number; ay: number; bx: number; by: number; use: number; line: Int32Array }[];

/** Reads a file written by scripts/streets.mjs. */
export function unpack(name: string, bytes: Uint8Array): Tile {
  let at = 0;
  const next = () => {
    let n = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= bytes.length) throw new Error(`Street tile ${name} is cut short`);
      const byte = bytes[at++];
      n |= (byte & 127) << shift;
      if (byte < 128) return n >>> 0;
    }
  };
  const signed = () => {
    const n = next();
    return n & 1 ? -(n + 1) / 2 : n / 2;
  };
  let [x, y] = name.split("_").map((n) => Math.round(Number(n) * TILE * SCALE));
  const corners = Array.from({ length: next() }, () => [(x += signed()), (y += signed())]);
  let previous = 0;
  return Array.from({ length: next() }, () => {
    const from = (previous += next());
    const [a, b] = [corners[from], corners[from + signed()]];
    const use = next();
    const middle = next();
    const line = new Int32Array(middle * 2 + 4);
    line.set(a);
    for (let i = 1; i <= middle; i++) {
      line[i * 2] = line[i * 2 - 2] + signed();
      line[i * 2 + 1] = line[i * 2 - 1] + signed();
    }
    line.set(b, middle * 2 + 2);
    return { ax: a[0], ay: a[1], bx: b[0], by: b[1], use, line };
  });
}

/** Where a place meets the streets: a spot along an edge. */
type Snap = { edge: number; along: number; gap: number; spot: [number, number] };
/** A search outward from one place. It picks up where it left off when asked about somewhere farther. */
type Search = { from: Snap; cost: Float64Array; via: Int32Array; done: Uint8Array; heap: Heap };

/** Smallest cost first. */
class Heap {
  private keys: number[] = [];
  private nodes: number[] = [];
  get size() { return this.keys.length; }
  get least() { return this.keys[0] ?? Infinity; }
  push(key: number, node: number) {
    let i = this.keys.length;
    while (i) {
      const up = (i - 1) >> 1;
      if (this.keys[up] <= key) break;
      this.keys[i] = this.keys[up];
      this.nodes[i] = this.nodes[up];
      i = up;
    }
    this.keys[i] = key;
    this.nodes[i] = node;
  }
  pop(): number {
    const top = this.nodes[0];
    const key = this.keys.pop()!;
    const node = this.nodes.pop()!;
    const n = this.keys.length;
    if (n) {
      let i = 0;
      for (;;) {
        let child = i * 2 + 1;
        if (child >= n) break;
        if (child + 1 < n && this.keys[child + 1] < this.keys[child]) child++;
        if (this.keys[child] >= key) break;
        this.keys[i] = this.keys[child];
        this.nodes[i] = this.nodes[child];
        i = child;
      }
      this.keys[i] = key;
      this.nodes[i] = node;
    }
    return top;
  }
}

/** Finds ways along the loaded streets. */
export class Streets implements Times {
  private edges: Edge[] = [];
  private corners = 0;
  /** West, south, east and north of each edge, to skip far ones quickly. */
  private bounds: Int32Array;
  /** Edges by grid square, for finding the ones near a place. */
  private squares = new Map<number, number[]>();
  /** Edges at each corner, as linked lists: 2 * edge, plus 1 at its far end. */
  private head: Int32Array;
  private link: Int32Array;
  private snaps = new Map<string, Snap | null>();
  private searches = new Map<string, Search>();
  private routes = new Map<string, Route | null>();
  private readonly mx: number;

  constructor(private tiles: Map<string, Tile>) {
    const ids = new Map<number, number>();
    const corner = (x: number, y: number) => {
      const key = (x + 2e7) * 4e7 + y + 2e7;
      let id = ids.get(key);
      if (id === undefined) ids.set(key, (id = ids.size));
      return id;
    };
    const lat = [...tiles.keys()].reduce((sum, name) => sum + (Number(name.split("_")[1]) + 0.5) * TILE, 0) / (tiles.size || 1);
    this.mx = mLon(lat) / SCALE;
    for (const tile of tiles.values()) {
      for (const { ax, ay, bx, by, use, line } of tile) {
        let length = 0;
        for (let i = 2; i < line.length; i += 2) length += this.gap(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
        const bike = Math.floor(use / WALK);
        this.edges.push({ a: corner(ax, ay), b: corner(bx, by), line, length, walk: use % WALK, forward: bike % 6, back: Math.floor(bike / 6) });
      }
    }
    this.corners = ids.size;
    this.bounds = new Int32Array(this.edges.length * 4);
    this.edges.forEach(({ line }, i) => {
      let [w, s, e, n] = [line[0], line[1], line[0], line[1]];
      for (let j = 2; j < line.length; j += 2) {
        w = Math.min(w, line[j]);
        e = Math.max(e, line[j]);
        s = Math.min(s, line[j + 1]);
        n = Math.max(n, line[j + 1]);
      }
      this.bounds.set([w, s, e, n], i * 4);
      for (let x = Math.floor(w / SQUARE); x <= Math.floor(e / SQUARE); x++) {
        for (let y = Math.floor(s / SQUARE); y <= Math.floor(n / SQUARE); y++) {
          const id = x * 1e6 + y;
          const list = this.squares.get(id);
          if (list) list.push(i);
          else this.squares.set(id, [i]);
        }
      }
    });
    this.head = new Int32Array(ids.size).fill(-1);
    this.link = new Int32Array(this.edges.length * 2);
    this.edges.forEach(({ a, b }, i) => {
      this.link[i * 2] = this.head[a];
      this.head[a] = i * 2;
      this.link[i * 2 + 1] = this.head[b];
      this.head[b] = i * 2 + 1;
    });
  }

  walk = (from: Point, to: Point) => {
    const route = this.route(from, to, "walk");
    return route ? walkMinutes(route.meters) : ROUGH.walk(from, to);
  };
  ride = (from: Point, to: Point) => {
    const route = this.route(from, to, "ride");
    return route ? rideMinutes(route.meters) : ROUGH.ride(from, to);
  };

  /** The way to go, or nothing if the streets between aren't loaded or don't connect. */
  route(from: Point, to: Point, how: How): Route | null {
    const [a, b] = [`${from.lat},${from.lon}`, `${to.lat},${to.lon}`];
    const key = `${how} ${a} ${b}`;
    let route = this.routes.get(key);
    if (route !== undefined) return route;
    // Walking is the same both ways, so reuse a search from the other end.
    const flip = how === "walk" && !this.searches.has(`${how} ${a}`) && this.searches.has(`${how} ${b}`);
    route = flip ? this.find(to, from, how) : this.find(from, to, how);
    if (flip && route) route = { ...route, line: [...route.line].reverse() };
    this.routes.set(key, route);
    return route;
  }

  private gap(dx: number, dy: number) {
    return Math.hypot(dx * this.mx, (dy * M_LAT) / SCALE);
  }
  private feel(edge: Edge, how: How, forward: boolean) {
    return FEEL[how][how === "walk" ? edge.walk : forward ? edge.forward : edge.back];
  }

  private snap(p: Point, how: How): Snap | null {
    const key = `${how} ${p.lat},${p.lon}`;
    const old = this.snaps.get(key);
    if (old !== undefined) return old;
    const [px, py] = [p.lon * SCALE, p.lat * SCALE];
    let best: Snap | null = null;
    let limit = OFF_STREET;
    const { bounds } = this;
    const [reachX, reachY] = [OFF_STREET / this.mx, (OFF_STREET * SCALE) / M_LAT];
    const nearby: number[] = [];
    for (let x = Math.floor((px - reachX) / SQUARE); x <= Math.floor((px + reachX) / SQUARE); x++) {
      for (let y = Math.floor((py - reachY) / SQUARE); y <= Math.floor((py + reachY) / SQUARE); y++) nearby.push(...(this.squares.get(x * 1e6 + y) ?? []));
    }
    for (const i of nearby) {
      const x = limit / this.mx;
      const y = (limit * SCALE) / M_LAT;
      if (px < bounds[i * 4] - x || px > bounds[i * 4 + 2] + x || py < bounds[i * 4 + 1] - y || py > bounds[i * 4 + 3] + y) continue;
      const edge = this.edges[i];
      if (!(how === "walk" ? edge.walk : edge.forward || edge.back)) continue;
      const { line } = edge;
      let passed = 0;
      for (let j = 2; j < line.length; j += 2) {
        const [ax, ay] = [line[j - 2], line[j - 1]];
        const [dx, dy] = [(line[j] - ax) * this.mx, ((line[j + 1] - ay) * M_LAT) / SCALE];
        const [qx, qy] = [(px - ax) * this.mx, ((py - ay) * M_LAT) / SCALE];
        const size = Math.hypot(dx, dy);
        const t = size ? Math.max(0, Math.min(1, (qx * dx + qy * dy) / (size * size))) : 0;
        const gap = Math.hypot(qx - t * dx, qy - t * dy);
        if (gap < limit) {
          limit = gap;
          best = { edge: i, along: passed + t * size, gap, spot: [ax + t * (line[j] - ax), ay + t * (line[j + 1] - ay)] };
        }
        passed += size;
      }
    }
    this.snaps.set(key, best);
    return best;
  }

  private search(from: Snap, key: string, how: How): Search {
    let search = this.searches.get(key);
    if (search) return search;
    search = { from, cost: new Float64Array(this.corners).fill(Infinity), via: new Int32Array(this.corners).fill(-1), done: new Uint8Array(this.corners), heap: new Heap() };
    const edge = this.edges[from.edge];
    const start = (node: number, cost: number) => {
      if (cost >= search!.cost[node]) return;
      search!.cost[node] = cost;
      search!.heap.push(cost, node);
    };
    if (this.feel(edge, how, true)) start(edge.b, (edge.length - from.along) * this.feel(edge, how, true));
    if (this.feel(edge, how, false)) start(edge.a, from.along * this.feel(edge, how, false));
    this.searches.set(key, search);
    return search;
  }

  private find(from: Point, to: Point, how: How): Route | null {
    if (tilesIn(boxAround([from, to])).some((name) => !this.tiles.has(name))) return null;
    const [a, b] = [this.snap(from, how), this.snap(to, how)];
    if (!a || !b) return null;
    const edge = this.edges[b.edge];
    const cap = TOO_LONG(meters(from, to));
    const [onward, back] = [this.feel(edge, how, true), this.feel(edge, how, false)];

    // Both ends on one street, going an allowed way.
    let best = Infinity;
    let last = -1;
    if (a.edge === b.edge && (b.along >= a.along ? onward : back)) best = Math.abs(b.along - a.along) * (b.along >= a.along ? onward : back);

    const s = this.search(a, `${how} ${from.lat},${from.lon}`, how);
    const settle = () => {
      const viaA = onward && s.done[edge.a] ? s.cost[edge.a] + b.along * onward : Infinity;
      const viaB = back && s.done[edge.b] ? s.cost[edge.b] + (edge.length - b.along) * back : Infinity;
      if (Math.min(viaA, viaB) < best) {
        best = Math.min(viaA, viaB);
        last = viaA <= viaB ? edge.a : edge.b;
      }
    };
    settle();
    while (s.heap.size && s.heap.least < best && s.heap.least < cap * 2) {
      const node = s.heap.pop();
      if (s.done[node]) continue;
      s.done[node] = 1;
      for (let k = this.head[node]; k >= 0; k = this.link[k]) {
        const next = this.edges[k >> 1];
        const forward = !(k & 1);
        const feel = this.feel(next, how, forward);
        if (!feel) continue;
        const end = forward ? next.b : next.a;
        const cost = s.cost[node] + next.length * feel;
        if (cost < s.cost[end]) {
          s.cost[end] = cost;
          s.via[end] = k;
          s.heap.push(cost, end);
        }
      }
      if (node === edge.a || node === edge.b) settle();
    }
    if (best === Infinity) return null;

    // Walk back from the end to the start, then turn it around.
    const path: [number, number][] = [b.spot];
    if (last < 0) path.push(...this.part(edge, b.along, a.along));
    else {
      path.push(...this.part(edge, b.along, last === edge.a ? 0 : edge.length));
      let node = last;
      while (s.via[node] >= 0) {
        const k = s.via[node];
        const e = this.edges[k >> 1];
        path.push(...(k & 1 ? this.part(e, 0, e.length) : this.part(e, e.length, 0)));
        node = k & 1 ? e.b : e.a;
      }
      const first = this.edges[a.edge];
      // The search left the first street at whichever end this path came from.
      path.push(...this.part(first, node === first.b ? first.length : 0, a.along));
    }
    path.push(a.spot);
    path.reverse();
    let total = a.gap + b.gap;
    for (let i = 1; i < path.length; i++) total += this.gap(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    if (total > cap) return null;
    const line = path.map(([x, y]): [number, number] => [x / SCALE, y / SCALE]);
    return { meters: total, line: [[from.lon, from.lat], ...line, [to.lon, to.lat]] };
  }

  /** The bends and corners of a street between two distances along it, in the direction of travel. */
  private part({ line, length }: Edge, from: number, to: number): [number, number][] {
    const [low, high] = [Math.min(from, to) - 1e-6, Math.max(from, to) + 1e-6];
    const out: [number, number][] = [];
    let passed = 0;
    for (let i = 0; i < line.length; i += 2) {
      if (i) passed = i === line.length - 2 ? length : passed + this.gap(line[i] - line[i - 2], line[i + 1] - line[i - 1]);
      if (passed >= low && passed <= high) out.push([line[i], line[i + 1]]);
    }
    return from <= to ? out : out.reverse();
  }
}
