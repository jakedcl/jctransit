import { sideOf } from "@config/network";
import { arrivalAt, departures, type Departure, type LiveIndex } from "./engine";
import { meters, walkMinutes, type Point } from "./geo";
import { canExit, type Net, type Stop } from "./net";

const MINUTE = 60_000;
const MAX_WALK: Record<string, number> = { path: 1600, ferry: 1500, rail: 1300, bus: 700 };
const MAX_TRANSFER_WALK = 400;
const SEARCH_WINDOW = 90 * MINUTE;
/** Time to get from the street to the platform or dock. */
const BOARDING = 1 * MINUTE;

export type Leg = { departure: Departure; from: Stop; to: Stop; exit: number; arrive: number };
export type Trip = {
  id: string;
  leave: number;
  arrive: number;
  walkTo: number;
  transferWalk: number;
  walkFrom: number;
  legs: Leg[];
  /** Later departures of the first leg. */
  next: Departure[];
};
export type Plan = { trips: Trip[]; walkOnly: number | null };

function reachable(net: Net, p: Point): Map<string, number> {
  const side = sideOf(p.lat, p.lon);
  const out = new Map<string, number>();
  for (const s of net.stops.values()) {
    // Nobody walks across the Hudson.
    if (s.side !== side) continue;
    const m = meters(p, s);
    if (m <= MAX_WALK[s.mode]) out.set(s.id, walkMinutes(m));
  }
  return out;
}

/** Transfers always touch a train, light rail or ferry; bus to bus isn't useful for crossing. */
function transfersFrom(net: Net) {
  const hubs = [...net.stops.values()].filter((s) => s.mode !== "bus");
  const memo = new Map<string, { id: string; walk: number }[]>();
  return (id: string) => {
    let list = memo.get(id);
    if (!list) {
      const s = net.stops.get(id)!;
      const pool = s.mode === "bus" ? hubs : [...net.stops.values()];
      list = pool.filter((t) => t.side === s.side && meters(s, t) <= MAX_TRANSFER_WALK)
        .map((t) => ({ id: t.id, walk: t.id === id ? 0 : walkMinutes(meters(s, t)) }));
      memo.set(id, list);
    }
    return list;
  };
}

/** Rides with up to one transfer, earliest arrival first, at most one per combination of routes. */
export function plan(net: Net, live: LiveIndex | null, from: Point, to: Point, at: number): Plan {
  const access = reachable(net, from);
  const egress = reachable(net, to);
  const transfers = transfersFrom(net);
  const best = new Map<string, Trip>();
  const memo = new Map<string, Departure[]>();
  const horizon = at + SEARCH_WINDOW * 2;
  const leaving = (stop: string) => {
    let list = memo.get(stop);
    if (!list) {
      list = departures(net, live, stop, at, horizon).filter((d) => !d.canceled);
      memo.set(stop, list);
    }
    return list;
  };
  /** First departure of each pattern after a time. */
  const firstOf = (stop: string, after: number) => {
    const seen = new Map<number, Departure>();
    for (const d of leaving(stop)) if (d.at >= after && !seen.has(d.pattern.id)) seen.set(d.pattern.id, d);
    return [...seen.values()];
  };
  const keep = (trip: Trip) => {
    const old = best.get(trip.id);
    const walk = (t: Trip) => t.walkTo + t.transferWalk + t.walkFrom;
    if (!old || trip.arrive < old.arrive || (trip.arrive === old.arrive && walk(trip) < walk(old))) best.set(trip.id, trip);
  };
  const label = (d: Departure) => (d.route.id === "ATW" ? "YEL" : d.route.id);

  for (const [startId, walkTo] of access) {
    const start = net.stops.get(startId)!;
    for (const d of firstOf(startId, at + walkTo * MINUTE + BOARDING)) {
      if (d.at > at + SEARCH_WINDOW) continue;
      const leave = d.at - walkTo * MINUTE - BOARDING;
      const last = d.pattern.stops.length - 1;
      for (let i = d.index + 1; i <= last; i++) {
        if (!canExit(d.pattern, i)) continue;
        const stop = net.stops.get(d.pattern.stops[i])!;
        const arrive = arrivalAt(d, i);
        const leg: Leg = { departure: d, from: start, to: stop, exit: i, arrive };
        const walkFrom = egress.get(stop.id);
        if (walkFrom !== undefined) {
          keep({ id: label(d), leave, arrive: arrive + walkFrom * MINUTE, walkTo, transferWalk: 0, walkFrom, legs: [leg], next: [] });
        }
        for (const t of transfers(stop.id)) {
          for (const e of firstOf(t.id, arrive + t.walk * MINUTE + BOARDING)) {
            if (label(e) === label(d)) continue;
            if (d.route.mode === "bus" && e.route.mode === "bus") continue;
            for (let j = e.index + 1; j < e.pattern.stops.length; j++) {
              const end = egress.get(e.pattern.stops[j]);
              if (end === undefined || !canExit(e.pattern, j)) continue;
              const done = arrivalAt(e, j);
              keep({
                id: `${label(d)}+${label(e)}`, leave, arrive: done + end * MINUTE, walkTo, transferWalk: t.walk, walkFrom: end,
                legs: [leg, { departure: e, from: net.stops.get(t.id)!, to: net.stops.get(e.pattern.stops[j])!, exit: j, arrive: done }],
                next: [],
              });
            }
          }
        }
      }
    }
  }

  const all = [...best.values()].sort((a, b) => a.arrive - b.arrive || a.legs.length - b.legs.length);
  const direct = all.find((t) => t.legs.length === 1);
  const kinds = new Set<string>();
  const trips = all.filter((t) => {
    if (t.arrive > all[0].arrive + 45 * MINUTE) return false;
    if (t.legs.length === 1) return true;
    // Keep one transfer per kind of trip ("light rail, then PATH"), and only if it helps.
    const kind = t.legs.map((l) => l.departure.route.mode).join("+");
    if (kinds.has(kind)) return false;
    if (direct && t.arrive > direct.arrive - 3 * MINUTE) return false;
    kinds.add(kind);
    return true;
  }).slice(0, 6);
  for (const t of trips) {
    const { departure: d, to: exit } = t.legs[0];
    t.next = leaving(t.legs[0].from.id)
      .filter((n) => n.at > d.at && label(n) === label(d) && n.pattern.stops.indexOf(exit.id, n.index + 1) > 0).slice(0, 2);
  }
  const sameSide = sideOf(from.lat, from.lon) === sideOf(to.lat, to.lon);
  const walk = walkMinutes(meters(from, to));
  return { trips, walkOnly: sameSide && walk <= 30 ? walk : null };
}
