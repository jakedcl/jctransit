import type { BikeData } from "@config/live";
import docks from "../data/docks.json";
import { meters, walkMinutes, type Point } from "./geo";
import type { Net, Stop } from "./net";
import { nearest } from "./net";

export type Dock = Point & { id: string; name: string; bikes: number; electric: number; spaces: number };
export type BikeTrip = {
  station: Stop; from: Dock; to: Dock; walkTo: number; ride: number; walkFrom: number; total: number;
  /** Minutes to walk the whole way instead. */
  walkOnly: number;
};

const MAX_WALK_TO_DOCK = 800;
const MAX_WALK_FROM_DOCK = 400;
/** Closer than this, nobody unlocks a bike. */
const TOO_CLOSE = 500;
const MAX_RIDE = 5000;
/** Counts change while the rider walks over, so skip docks down to their last bike or space when others will do. */
const SAFE = 3;

/** Every dock that is reporting, with its live counts. */
export function readDocks(data: BikeData): Dock[] {
  return (docks as [string, string, number, number][]).flatMap(([id, name, lat, lon]) => {
    const counts = data.docks[id];
    return counts ? [{ id, name, lat, lon, bikes: counts[0], electric: counts[1], spaces: counts[2] }] : [];
  });
}

/** Streets add a quarter to the distance. About 9 mph with stops, plus a minute to unlock. */
const rideMinutes = (m: number) => 1 + Math.max(1, Math.round((m * 1.25) / 240));

/** The quickest way to bike to the PATH station nearest a place in New Jersey. Nothing if walking is as quick. */
export function bikeToPath(net: Net, docks: Dock[], place: Point): BikeTrip | null {
  const [closest] = nearest(net, place, MAX_RIDE, (s) => s.mode === "path" && s.side === "nj");
  if (!closest || closest.distance < TOO_CLOSE) return null;
  const station = closest.stop;
  const walkOnly = walkMinutes(closest.distance);
  const usable = (from: Point, limit: number, count: (d: Dock) => number) => {
    const near = docks.filter((d) => count(d) > 0 && meters(from, d) <= limit);
    const safe = near.filter((d) => count(d) >= SAFE);
    return safe.length ? safe : near;
  };
  let best: BikeTrip | null = null;
  for (const from of usable(place, MAX_WALK_TO_DOCK, (d) => d.bikes)) {
    for (const to of usable(station, MAX_WALK_FROM_DOCK, (d) => d.spaces)) {
      if (from.id === to.id) continue;
      const walkTo = walkMinutes(meters(place, from));
      const ride = rideMinutes(meters(from, to));
      const walkFrom = walkMinutes(meters(to, station));
      const total = walkTo + ride + walkFrom;
      if (total >= walkOnly) continue;
      // On a tie, less walking wins.
      if (!best || total < best.total || (total === best.total && walkTo + walkFrom < best.walkTo + best.walkFrom)) best = { station, from, to, walkTo, ride, walkFrom, total, walkOnly };
    }
  }
  return best;
}
