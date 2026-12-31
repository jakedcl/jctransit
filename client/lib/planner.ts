import { sideOf } from "@config/network";
import { bikeRide, DOCK_REACH, MAX_RIDE, type BikeRide, type Dock } from "./bikes";
import { arrivalAt, departures, type Departure, type LiveIndex } from "./engine";
import { meters, type Point } from "./geo";
import { canExit, type Net, type Stop } from "./net";
import { type Box, boxAround, type How, ROUGH, type Times } from "./streets";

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
  /** Set when biking to the first station, or from the last one, beats walking. */
  bikeTo?: BikeRide;
  bikeFrom?: BikeRide;
  legs: Leg[];
  /** Later departures of the first leg. */
  next: Departure[];
};
export type Plan = { trips: Trip[]; walkOnly: number | null };

type Way = { stop: string; minutes: number; walk: number; bike?: BikeRide };

/** Ways between a place and the stops around it: on foot, or by bike to PATH and ferries. */
function ways(net: Net, p: Point, docks: Dock[] | null, station: "from" | "to", times: Times): Way[] {
  const list: Way[] = [...reachable(net, p, times)].map(([stop, minutes]) => ({ stop, minutes, walk: minutes }));
  if (!docks || sideOf(p.lat, p.lon) !== "nj") return list;
  for (const s of net.stops.values()) {
    if (s.side !== "nj" || (s.mode !== "path" && s.mode !== "ferry")) continue;
    const bike = station === "to" ? bikeRide(docks, p, s, "to", times) : bikeRide(docks, s, p, "from", times);
    if (bike) list.push({ stop: s.id, minutes: bike.total, walk: bike.walkTo + bike.walkFrom, bike });
  }
  return list;
}

function reachable(net: Net, p: Point, times: Times): Map<string, number> {
  const side = sideOf(p.lat, p.lon);
  const out = new Map<string, number>();
  for (const s of net.stops.values()) {
    // Nobody walks across the Hudson.
    if (s.side !== side) continue;
    if (meters(p, s) <= MAX_WALK[s.mode]) out.set(s.id, times.walk(p, s));
  }
  return out;
}

/** Transfers always touch a train, light rail or ferry; bus to bus isn't useful for crossing. */
function transfersFrom(net: Net, times: Times) {
  const hubs = [...net.stops.values()].filter((s) => s.mode !== "bus");
  const memo = new Map<string, { id: string; walk: number }[]>();
  return (id: string) => {
    let list = memo.get(id);
    if (!list) {
      const s = net.stops.get(id)!;
      const pool = s.mode === "bus" ? hubs : [...net.stops.values()];
      list = pool.filter((t) => t.side === s.side && meters(s, t) <= MAX_TRANSFER_WALK)
        .map((t) => ({ id: t.id, walk: t.id === id ? 0 : times.walk(s, t) }));
      memo.set(id, list);
    }
    return list;
  };
}

export type Stretch = { how: How; from: Point; to: Point };
/** The parts of a trip on foot or by bike, in order. */
export function onStreets(trip: Trip, from: Point, to: Point): Stretch[] {
  const between = (a: Point, b: Point, ride?: BikeRide): Stretch[] => (ride
    ? [{ how: "walk", from: a, to: ride.from }, { how: "ride", from: ride.from, to: ride.to }, { how: "walk", from: ride.to, to: b }]
    : [{ how: "walk", from: a, to: b }]);
  const { legs } = trip;
  return [
    ...between(from, legs[0].from, trip.bikeTo),
    ...legs.slice(1).flatMap((l, i) => (legs[i].to.id === l.from.id ? [] : between(legs[i].to, l.from))),
    ...between(legs[legs.length - 1].to, to, trip.bikeFrom),
  ];
}

/** Everywhere a trip might go on foot or by bike, so those streets can be loaded first. */
export function streetsNeeded(net: Net, p: Point, bikes: boolean): Box[] {
  const side = sideOf(p.lat, p.lon);
  const boxes = [...net.stops.values()].filter((s) => s.side === side && meters(p, s) <= MAX_WALK[s.mode]).map((s) => boxAround([p, s]));
  if (!bikes || side !== "nj") return boxes;
  return [...boxes, ...[...net.stops.values()].filter((s) => s.side === "nj" && (s.mode === "path" || s.mode === "ferry") && meters(p, s) <= MAX_RIDE)
    .map((s) => boxAround([p, s], DOCK_REACH))];
}

/**
 * Rides with up to one transfer, earliest arrival first, at most one per combination of routes.
 * Pass docks with live counts to consider biking to or from the station.
 */
export function plan(net: Net, live: LiveIndex | null, from: Point, to: Point, at: number, docks: Dock[] | null = null, times: Times = ROUGH): Plan {
  const access = ways(net, from, docks, "to", times);
  const egress = new Map<string, Way[]>();
  for (const w of ways(net, to, docks, "from", times)) egress.set(w.stop, [...(egress.get(w.stop) ?? []), w]);
  const transfers = transfersFrom(net, times);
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

  for (const { stop: startId, minutes: before, walk: walkTo, bike: bikeTo } of access) {
    const start = net.stops.get(startId)!;
    // One bike ride per trip is plenty.
    const exits = (stop: string) => (egress.get(stop) ?? []).filter((w) => !(bikeTo && w.bike));
    // Bike trips are kept for each station, so the best one can be picked at the end.
    const name = (rides: string, end: Way) => `${bikeTo ? `${startId}>` : ""}${rides}${end.bike ? `>${end.stop}` : ""}`;
    for (const d of firstOf(startId, at + before * MINUTE + BOARDING)) {
      if (d.at > at + SEARCH_WINDOW) continue;
      const leave = d.at - before * MINUTE - BOARDING;
      const last = d.pattern.stops.length - 1;
      for (let i = d.index + 1; i <= last; i++) {
        if (!canExit(d.pattern, i)) continue;
        const stop = net.stops.get(d.pattern.stops[i])!;
        const arrive = arrivalAt(d, i);
        const leg: Leg = { departure: d, from: start, to: stop, exit: i, arrive };
        for (const end of exits(stop.id)) {
          keep({
            id: name(label(d), end), leave, arrive: arrive + end.minutes * MINUTE, walkTo, transferWalk: 0, walkFrom: end.walk,
            bikeTo, bikeFrom: end.bike, legs: [leg], next: [],
          });
        }
        for (const t of transfers(stop.id)) {
          for (const e of firstOf(t.id, arrive + t.walk * MINUTE + BOARDING)) {
            if (label(e) === label(d)) continue;
            if (d.route.mode === "bus" && e.route.mode === "bus") continue;
            for (let j = e.index + 1; j < e.pattern.stops.length; j++) {
              if (!canExit(e.pattern, j)) continue;
              for (const end of exits(e.pattern.stops[j])) {
                const done = arrivalAt(e, j);
                keep({
                  id: name(`${label(d)}+${label(e)}`, end), leave, arrive: done + end.minutes * MINUTE, walkTo, transferWalk: t.walk, walkFrom: end.walk,
                  bikeTo, bikeFrom: end.bike,
                  legs: [leg, { departure: e, from: net.stops.get(t.id)!, to: net.stops.get(e.pattern.stops[j])!, exit: j, arrive: done }],
                  next: [],
                });
              }
            }
          }
        }
      }
    }
  }

  const bikes = (t: Trip) => Boolean(t.bikeTo ?? t.bikeFrom);
  const all = [...best.values()].sort((a, b) => a.arrive - b.arrive || a.legs.length - b.legs.length || Number(bikes(a)) - Number(bikes(b)) || b.leave - a.leave);
  const direct = all.find((t) => t.legs.length === 1 && !bikes(t));
  const kinds = new Set<string>();
  const onFoot = all.filter((t) => {
    if (bikes(t)) return false;
    if (t.arrive > all[0].arrive + 45 * MINUTE) return false;
    if (t.legs.length === 1) return true;
    // Keep one transfer per kind of trip ("light rail, then PATH"), and only if it helps.
    const kind = t.legs.map((l) => l.departure.route.mode).join("+");
    if (kinds.has(kind)) return false;
    if (direct && t.arrive > direct.arrive - 3 * MINUTE) return false;
    kinds.add(kind);
    return true;
  });
  // Show one bike trip, and only if every other trip shown arrives later or takes longer.
  const length = (t: Trip) => t.arrive - t.leave;
  const [bikeTrip] = all
    .filter((t) => bikes(t) && t.arrive <= all[0].arrive + 45 * MINUTE && !onFoot.some((o) => o.arrive <= t.arrive && length(o) <= length(t)))
    .sort((a, b) => a.arrive + length(a) - (b.arrive + length(b)));
  const trips = all.filter((t) => t === bikeTrip || onFoot.includes(t)).slice(0, 6);
  for (const t of trips) {
    const { departure: d, to: exit } = t.legs[0];
    t.next = leaving(t.legs[0].from.id)
      .filter((n) => n.at > d.at && label(n) === label(d) && n.pattern.stops.indexOf(exit.id, n.index + 1) > 0).slice(0, 2);
  }
  const sameSide = sideOf(from.lat, from.lon) === sideOf(to.lat, to.lon);
  const walk = times.walk(from, to);
  return { trips, walkOnly: sameSide && walk <= 30 ? walk : null };
}
