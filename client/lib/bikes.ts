import type { BikeData } from "@config/live";
import { meters, type Point } from "./geo";
import type { Net, Stop } from "./net";
import { nearest } from "./net";
import { ROUGH, type Times } from "./streets";

export type Dock = Point & { id: string; name: string; bikes: number; electric: number; spaces: number };
/** Walk to a dock, ride to another, walk the rest. */
export type BikeRide = { from: Dock; to: Dock; walkTo: number; ride: number; walkFrom: number; total: number };
export type BikeTrip = BikeRide & {
  station: Stop;
  /** Minutes to walk the whole way instead. */
  walkOnly: number;
};

const MAX_WALK_FROM_PLACE = 800;
const MAX_WALK_FROM_STATION = 400;
/** Docks can be on the far side of either end, and the way to them can bend a little farther. */
export const DOCK_REACH = MAX_WALK_FROM_PLACE + 300;
/** Closer than this, nobody unlocks a bike. */
const TOO_CLOSE = 500;
export const MAX_RIDE = 5000;
/** Counts change while the rider walks over, so skip docks down to their last bike or space when others will do. */
const SAFE = 3;

export type DockRow = [id: string, name: string, lat: number, lon: number];

/** Every dock that is reporting, with its live counts. */
export function readDocks(docks: DockRow[], data: BikeData): Dock[] {
  return docks.flatMap(([id, name, lat, lon]) => {
    const counts = data.docks[id];
    return counts ? [{ id, name, lat, lon, bikes: counts[0], electric: counts[1], spaces: counts[2] }] : [];
  });
}

/** The quickest bike ride between a place and a station, either way. Nothing if walking is as quick. */
export function bikeRide(docks: Dock[], from: Point, to: Point, station: "from" | "to", times: Times = ROUGH): BikeRide | null {
  const distance = meters(from, to);
  if (distance < TOO_CLOSE || distance > MAX_RIDE) return null;
  const walkOnly = times.walk(from, to);
  const usable = (p: Point, limit: number, count: (d: Dock) => number) => {
    const near = docks.filter((d) => count(d) > 0 && meters(p, d) <= limit);
    const safe = near.filter((d) => count(d) >= SAFE);
    return safe.length ? safe : near;
  };
  const reach = (end: "from" | "to") => (end === station ? MAX_WALK_FROM_STATION : MAX_WALK_FROM_PLACE);
  const ends = usable(to, reach("to"), (d) => d.spaces);
  let best: BikeRide | null = null;
  for (const a of usable(from, reach("from"), (d) => d.bikes)) {
    for (const b of ends) {
      if (a.id === b.id) continue;
      const walkTo = times.walk(from, a);
      const ride = times.ride(a, b);
      const walkFrom = times.walk(b, to);
      const total = walkTo + ride + walkFrom;
      if (total >= walkOnly) continue;
      // On a tie, less walking wins.
      if (!best || total < best.total || (total === best.total && ride > best.ride)) best = { from: a, to: b, walkTo, ride, walkFrom, total };
    }
  }
  return best;
}

/** The quickest way to bike to the PATH station nearest a place in New Jersey. */
export function bikeToPath(net: Net, docks: Dock[], place: Point, times: Times = ROUGH): BikeTrip | null {
  const [closest] = nearest(net, place, MAX_RIDE, (s) => s.mode === "path" && s.side === "nj");
  const ride = closest && bikeRide(docks, place, closest.stop, "to", times);
  return ride ? { ...ride, station: closest.stop, walkOnly: times.walk(place, closest.stop) } : null;
}
