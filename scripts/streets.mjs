/** Turns OpenStreetMap ways into the small street map the app routes on. */
import { simplify } from "./geometry.mjs";
import { SCALE, TILE, tileName, WALK } from "../config/streets.ts";

const WALKABLE = new Set([
  "footway", "path", "pedestrian", "steps", "cycleway", "track", "living_street", "residential", "service", "unclassified", "road",
  "tertiary", "tertiary_link", "secondary", "secondary_link", "primary", "primary_link", "trunk", "trunk_link",
]);
/** How keen a rider is on each kind of street: 1 is best, 5 is a last resort. */
const RIDE = {
  cycleway: 1, living_street: 2, residential: 2, track: 3, service: 3, unclassified: 2, road: 3,
  tertiary: 3, tertiary_link: 3, secondary: 4, secondary_link: 4, primary: 5, primary_link: 5,
};
const CLOSED = new Set(["no", "private"]);
const ALLOWED = new Set(["yes", "designated", "permissive", "official"]);
const LANE = /^(lane|track|opposite_lane|opposite_track|separate)$/;

/** Who can use a way: walking either way, and biking forward and back. 0 means not allowed. */
export function classify(t) {
  const kind = t.highway;
  const none = { walk: 0, forward: 0, back: 0 };
  if (!WALKABLE.has(kind) || t.indoor === "yes") return none;
  const side = kind === "service" && /^(driveway|parking_aisle|drive-through|emergency_access)$/.test(t.service ?? "");
  const shut = CLOSED.has(t.access) || side;

  const separate = t.foot === "use_sidepath" || [t.sidewalk, t["sidewalk:both"], t["sidewalk:left"], t["sidewalk:right"]].includes("separate");
  const paved = /both|left|right|yes/.test(t.sidewalk ?? "") || separate;
  let walk = 1;
  if (CLOSED.has(t.foot) || (shut && !ALLOWED.has(t.foot))) walk = 0;
  else if (kind.startsWith("trunk") && !ALLOWED.has(t.foot) && !paved) walk = 0;
  else if (kind.startsWith("trunk") || separate) walk = 2;

  let ride = RIDE[kind] ?? 0;
  if (/^(footway|path|pedestrian)$/.test(kind)) ride = t.bicycle === "designated" ? 1 : ALLOWED.has(t.bicycle) ? 3 : 0;
  else if (kind.startsWith("trunk") && ALLOWED.has(t.bicycle)) ride = 5;
  if (CLOSED.has(t.bicycle) || t.bicycle === "dismount" || (shut && !ALLOWED.has(t.bicycle))) ride = 0;
  if (!ride) return { walk, forward: 0, back: 0 };

  const lane = (...sides) => sides.some((s) => LANE.test(t[`cycleway${s}`] ?? ""));
  const better = (on) => (on && ride > 1 ? Math.max(1, ride - 2) : ride);
  const oneway = t["oneway:bicycle"] ?? t.oneway ?? (t.junction === "roundabout" ? "yes" : "no");
  const against = /^opposite/.test(t.cycleway ?? "") || t["oneway:bicycle"] === "no"
    || [t["cycleway:left:oneway"], t["cycleway:right:oneway"], t["cycleway:both:oneway"]].some((v) => v === "-1" || v === "no");
  if (oneway === "-1") return { walk, forward: against ? better(true) : 0, back: better(lane("", ":left", ":right", ":both")) };
  if (oneway === "yes" || oneway === "1" || oneway === "true") {
    return { walk, forward: better(lane("", ":left", ":right", ":both")), back: against ? better(true) : 0 };
  }
  return { walk, forward: better(lane("", ":right", ":both")), back: better(lane("", ":left", ":both")) };
}

const grid = ([lon, lat]) => [Math.round(lon * SCALE), Math.round(lat * SCALE)];
const degrees = ([x, y]) => [x / SCALE, y / SCALE];

/** Splits ways into edges between junctions. Every junction gets its own grid point. */
export function toEdges(nodes, ways) {
  const uses = new Map();
  const kept = [];
  for (const way of ways) {
    const use = classify(way.tags);
    const ids = way.nodes.filter((id, i) => nodes.has(id) && id !== way.nodes[i - 1]);
    if ((!use.walk && !use.forward && !use.back) || ids.length < 2) continue;
    kept.push({ ids, use });
    ids.forEach((id, i) => uses.set(id, (uses.get(id) ?? 0) + (i === 0 || i === ids.length - 1 ? 2 : 1)));
  }
  const at = new Map();
  const taken = new Set();
  const junction = (id) => {
    let p = at.get(id);
    if (!p) {
      p = grid(nodes.get(id));
      // A bridge and the street under it can round to the same point. Keep them apart.
      while (taken.has(p.join())) p = [p[0] + 1, p[1]];
      taken.add(p.join());
      at.set(id, p);
    }
    return p;
  };
  const edges = [];
  for (const { ids, use } of kept) {
    let start = 0;
    for (let i = 1; i < ids.length; i++) {
      if (uses.get(ids[i]) < 2 && ids.indexOf(ids[i], start) === i) continue;
      const middle = ids.slice(start + 1, i).map((id) => grid(nodes.get(id)));
      const line = [junction(ids[start]), ...middle, junction(ids[i])];
      if (ids[start] !== ids[i]) edges.push({ a: ids[start], b: ids[i], line, ...use });
      else if (middle.length > 1) {
        // A loop back to the same corner: split it so both halves have different ends.
        const half = ids[start + 1 + (middle.length >> 1)];
        const h = 1 + (middle.length >> 1);
        junction(half);
        edges.push({ a: ids[start], b: half, line: [...line.slice(0, h), junction(half)], ...use }, { a: half, b: ids[i], line: [junction(half), ...line.slice(h + 1)], ...use });
      }
      start = i;
    }
  }
  return edges;
}

/** Joins edges that meet at a point where nothing else does. */
export function joinChains(edges) {
  const ends = new Map();
  const add = (id, e) => (ends.get(id) ?? ends.set(id, new Set()).get(id)).add(e);
  for (const e of edges) {
    add(e.a, e);
    add(e.b, e);
  }
  const flip = (e) => ({ a: e.b, b: e.a, line: [...e.line].reverse(), walk: e.walk, forward: e.back, back: e.forward });
  const live = new Set(edges);
  for (const [id, set] of ends) {
    if (set.size !== 2) continue;
    const [one, two] = set;
    const x = one.b === id ? one : flip(one);
    const y = two.a === id ? two : flip(two);
    if (x.a === y.b || x.walk !== y.walk || x.forward !== y.forward || x.back !== y.back) continue;
    // Two ways between the same corners would be confused for one another.
    if ([...ends.get(x.a)].some((e) => e !== one && (e.a === y.b || e.b === y.b))) continue;
    const joined = { ...x, b: y.b, line: [...x.line, ...y.line.slice(1)] };
    for (const e of [one, two]) {
      live.delete(e);
      ends.get(e.a).delete(e);
      ends.get(e.b).delete(e);
    }
    live.add(joined);
    add(joined.a, joined);
    add(joined.b, joined);
  }
  return [...live];
}

/** Groups of corners that can all reach each other. Tarjan's algorithm, without recursion. */
function groups(out) {
  const index = new Map();
  const low = new Map();
  const group = new Map();
  const stack = [];
  const sizes = [];
  for (const root of out.keys()) {
    if (index.has(root)) continue;
    const work = [[root, 0]];
    while (work.length) {
      const top = work[work.length - 1];
      const [v] = top;
      if (top[1] === 0) {
        index.set(v, index.size);
        low.set(v, index.get(v));
        stack.push(v);
      }
      const next = out.get(v) ?? [];
      if (top[1] < next.length) {
        const w = next[top[1]++];
        if (!index.has(w)) work.push([w, 0]);
        else if (!group.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
        continue;
      }
      work.pop();
      if (work.length) {
        const [up] = work[work.length - 1];
        low.set(up, Math.min(low.get(up), low.get(v)));
      }
      if (low.get(v) === index.get(v)) {
        let n = 0;
        let w;
        do {
          w = stack.pop();
          group.set(w, sizes.length);
          n++;
        } while (w !== v);
        sizes.push(n);
      }
    }
  }
  return { group, sizes };
}

/** Removes islands: bits of street that can't be reached from the rest of town, or can't be left. */
export function dropIslands(edges, smallest) {
  const inOne = (can) => {
    const out = new Map();
    const add = (a, b) => (out.get(a) ?? out.set(a, []).get(a)).push(b);
    for (const e of edges) {
      if (can(e, true)) add(e.a, e.b);
      if (can(e, false)) add(e.b, e.a);
    }
    for (const list of [...out.values()]) for (const id of list) if (!out.has(id)) out.set(id, []);
    const { group, sizes } = groups(out);
    return (e) => group.has(e.a) && group.get(e.a) === group.get(e.b) && sizes[group.get(e.a)] >= smallest;
  };
  const onFoot = inOne((e) => e.walk > 0);
  const byBike = inOne((e, forward) => (forward ? e.forward : e.back) > 0);
  return edges.flatMap((e) => {
    const walk = e.walk && onFoot(e) ? e.walk : 0;
    const bike = (e.forward || e.back) && byBike(e);
    return walk || bike ? [{ ...e, walk, forward: bike ? e.forward : 0, back: bike ? e.back : 0 }] : [];
  });
}

/** Whole numbers as bytes, small ones in one byte. */
function writer() {
  const bytes = [];
  const put = (n) => {
    while (n > 127) {
      bytes.push((n & 127) | 128);
      n >>>= 7;
    }
    bytes.push(n);
  };
  return { put, signed: (n) => put(n < 0 ? -2 * n - 1 : 2 * n), done: () => Uint8Array.from(bytes) };
}

/** Packs edges into one file per map tile. client/lib/streets.ts reads them back. */
export function pack(edges, tolerance) {
  const tiles = new Map();
  for (const e of edges) {
    const name = tileName(...e.line[0].map((n) => n / SCALE));
    tiles.set(name, [...(tiles.get(name) ?? []), e]);
  }
  const files = new Map();
  for (const [name, list] of tiles) {
    const [x0, y0] = name.split("_").map((n) => Math.round(Number(n) * TILE * SCALE));
    const corners = new Map();
    for (const e of list) for (const p of [e.line[0], e.line.at(-1)]) corners.set(p.join(), p);
    const sorted = [...corners.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const index = new Map(sorted.map((p, i) => [p.join(), i]));
    const w = writer();
    w.put(sorted.length);
    let last = [x0, y0];
    for (const p of sorted) {
      w.signed(p[0] - last[0]);
      w.signed(p[1] - last[1]);
      last = p;
    }
    w.put(list.length);
    let previous = 0;
    const rows = list.map((e) => ({ e, a: index.get(e.line[0].join()), b: index.get(e.line.at(-1).join()) })).sort((p, q) => p.a - q.a || p.b - q.b);
    for (const { e, a, b } of rows) {
      const middle = simplify(e.line.map(degrees), tolerance).slice(1, -1).map(grid);
      w.put(a - previous);
      w.signed(b - a);
      w.put(e.walk + WALK * (e.forward + 6 * e.back));
      w.put(middle.length);
      let from = e.line[0];
      for (const p of middle) {
        w.signed(p[0] - from[0]);
        w.signed(p[1] - from[1]);
        from = p;
      }
      previous = a;
    }
    files.set(name, w.done());
  }
  return files;
}

