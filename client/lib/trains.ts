import type { Boat, PathTrain } from "@config/live";
import type { Side } from "@config/network";
import type { LiveIndex } from "./engine";
import { along, headingNear, meters } from "./geo";
import type { Net } from "./net";

export type Train = { id: string; route: string; dir: Side; next: string; at: number; lon: number; lat: number; heading: number };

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
        out.push({ id: `${p.route}-${p.dir}-${i}-${Math.round(at / 60_000)}`, route: p.route, dir: p.dir, next: p.stops[i], at, ...along(track, 1 - left / run) });
      }
    }
  }
  return out;
}

/** At the dock a boat reports no useful heading, so point it along the route it takes next. */
const AT_DOCK = 150;

export function boatHeading(net: Net, live: LiveIndex, boat: Boat, tracks: Map<string, [number, number][]>, now: number): number | null {
  const pattern = boat.trip ? live.boatPattern.get(boat.trip) : undefined;
  const stops = live.data.ferry?.trips.find((t) => t.trip === boat.trip)?.stops;
  if (!pattern || !stops) return boat.bearing;
  const offset = pattern.stops.length - stops.length;
  const docked = pattern.stops.findIndex((id) => meters(net.stops.get(id)!, boat) < AT_DOCK);
  if (docked < 0 && boat.bearing !== null) return boat.bearing;
  const upcoming = stops.findIndex(([, at]) => at > now);
  const next = docked >= 0 ? docked + 1 : upcoming < 0 ? pattern.stops.length - 1 : upcoming + offset;
  const to = Math.max(1, Math.min(pattern.stops.length - 1, next));
  const track = tracks.get(`${pattern.stops[to - 1]}>${pattern.stops[to]}`);
  return track ? headingNear(track, boat) : boat.bearing;
}

export function trackIndex(shapes: GeoJSON.FeatureCollection<GeoJSON.LineString>) {
  const tracks = new Map<string, [number, number][]>();
  for (const f of shapes.features) {
    const pair = f.properties?.pair as string | undefined;
    if (!pair) continue;
    const [a, b] = pair.split("-").map((id) => `${f.properties?.mode}-${id}`);
    const line = f.geometry.coordinates as [number, number][];
    tracks.set(`${a}>${b}`, line);
    tracks.set(`${b}>${a}`, [...line].reverse());
  }
  return tracks;
}
