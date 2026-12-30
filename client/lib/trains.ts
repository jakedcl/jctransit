import type { PathTrain } from "@config/live";
import type { Side } from "@config/network";
import { along } from "./geo";
import type { Net } from "./net";

export type Train = { id: string; route: string; dir: Side; next: string; at: number; lon: number; lat: number };

/** Tolerance when deciding two station signs are counting down to the same train. */
const SAME_TRAIN_MS = 100_000;

/**
 * PATH publishes no train positions, only countdowns at each station. A train that station B
 * expects but the station before it no longer lists is between the two, and B's countdown says
 * how far along. These are estimates, and the app labels them that way.
 */
export function estimateTrains(
  net: Net, trains: PathTrain[], tracks: Map<string, [number, number][]>, now: number,
): Train[] {
  const out: Train[] = [];
  const signs = new Map<string, number[]>();
  for (const t of trains) {
    const key = `${t.line}|${t.dir}|path-${t.station}`;
    if (!signs.has(key)) signs.set(key, []);
    signs.get(key)!.push(t.at);
  }
  const seen = new Set<string>();
  for (const p of net.patterns) {
    if (net.routes.get(p.route)?.mode !== "path" || p.dir === "local" || seen.has(`${p.route}|${p.dir}`)) continue;
    seen.add(`${p.route}|${p.dir}`);
    for (let i = 1; i < p.stops.length; i++) {
      const run = (p.profiles[0][i] - p.profiles[0][i - 1]) * 60_000;
      const before = signs.get(`${p.route}|${p.dir}|${p.stops[i - 1]}`);
      const track = tracks.get(`${p.stops[i - 1]}>${p.stops[i]}`);
      if (!before || !track || run <= 0) continue;
      for (const at of signs.get(`${p.route}|${p.dir}|${p.stops[i]}`) ?? []) {
        const left = at - now;
        if (left < -30_000 || left > run) continue;
        if (before.some((b) => b > now && Math.abs(at - run - b) < SAME_TRAIN_MS)) continue;
        const [lon, lat] = along(track, 1 - left / run);
        out.push({ id: `${p.route}-${p.dir}-${i}-${Math.round(at / 60_000)}`, route: p.route, dir: p.dir, next: p.stops[i], at, lon, lat });
      }
    }
  }
  return out;
}

export function trackIndex(shapes: GeoJSON.FeatureCollection<GeoJSON.LineString>) {
  const tracks = new Map<string, [number, number][]>();
  for (const f of shapes.features) {
    const pair = f.properties?.pair as string | undefined;
    if (!pair) continue;
    const [a, b] = pair.split("-");
    const line = f.geometry.coordinates as [number, number][];
    tracks.set(`path-${a}>path-${b}`, line);
    tracks.set(`path-${b}>path-${a}`, [...line].reverse());
  }
  return tracks;
}
