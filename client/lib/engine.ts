import type { FerryTrip, LiveData, PathTrain } from "@config/live";
import { canBoard, type Net, type Pattern, type Route } from "./net";
import { dayStart } from "./time";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A boat counts as live only when it is reporting now and leaves within this long. */
const FERRY_LIVE_WINDOW = 45 * MINUTE;
/** Farthest a late boat is followed. */
const FERRY_MAX_LATE = 90 * MINUTE;
const FERRY_MATCH_WINDOW = 15 * MINUTE;
/** The PATH feed lists about two trains per line. The schedule takes over after the last one. */
const PATH_HANDOVER = 3 * MINUTE;

export type Departure = {
  key: string;
  route: Route;
  pattern: Pattern;
  /** Position of the boarding stop in the pattern. */
  index: number;
  at: number;
  live: boolean;
  canceled?: boolean;
  /** Minutes late against the schedule, when known. */
  late?: number;
  profile: number[];
  /** Predicted times by stop position, when the feed gives them. */
  times?: Map<number, number>;
};

type FerryMatch = { times: Map<number, number>; live: boolean; canceled: boolean };
export type LiveIndex = {
  data: LiveData;
  /** PATH trains by "station|direction". */
  path: Map<string, PathTrain[]> | null;
  /** Ferry predictions by scheduled trip key. */
  ferry: Map<string, FerryMatch>;
  /** Route of each ferry trip id in the live feed, for coloring boats. */
  boatPattern: Map<string, Pattern>;
};

const serviceDay = (at: number) => new Date(at).toISOString().slice(0, 10).replaceAll("-", "");

/** Service days that can have trips running between two times. */
function daysBetween(net: Net, from: number, to: number) {
  const first = dayStart(net.firstDate);
  const out: { day: number; start: number }[] = [];
  // Trips after midnight belong to the day before.
  for (let day = Math.max(0, Math.floor((from - first) / DAY) - 1); ; day++) {
    const noon = Date.UTC(+net.firstDate.slice(0, 4), +net.firstDate.slice(4, 6) - 1, +net.firstDate.slice(6) + day, 12);
    const start = dayStart(serviceDay(noon));
    if (start > to) return out;
    out.push({ day, start });
  }
}

type Run = { key: string; id?: string; day: number; start: number; profile: number[] };

/** Scheduled runs of a pattern that reach stop `index` between two times. */
function runs(net: Net, pattern: Pattern, index: number, days: { day: number; start: number }[], from: number, to: number) {
  const out: Run[] = [];
  for (const { day, start } of days) {
    for (let i = 0; i < pattern.trips.length; i++) {
      const [service, begins, p, id] = pattern.trips[i];
      if (net.services[service][day] !== "1") continue;
      const profile = pattern.profiles[p];
      const at = start + (begins + profile[index]) * MINUTE;
      if (at >= from && at <= to) out.push({ key: `${pattern.id}.${day}.${i}`, id, day, start: start + begins * MINUTE, profile });
    }
  }
  return out;
}

type FerryPair = { key: string; gap: number; pattern: Pattern; offset: number; trip: FerryTrip };

/**
 * Pairs each live ferry trip with its scheduled sailing. Trip ids are exact, but the ferry
 * company renumbers them when it republishes. If the ids point at sailings that are mostly
 * at the wrong time, pair by stops and closest time instead.
 */
function matchFerries(net: Net, trips: FerryTrip[], now: number): FerryPair[] {
  const patterns = net.patterns.filter((p) => net.routes.get(p.route)?.mode === "ferry");
  const days = daysBetween(net, now - DAY / 2, now + DAY);
  const pairs: (FerryPair & { sameId: boolean })[] = [];
  for (const trip of trips) {
    if (!trip.stops.length) continue;
    const ids = trip.stops.map(([id]) => `ferry-${id}`);
    const first = trip.stops[0][1];
    for (const pattern of patterns) {
      const offset = pattern.stops.length - ids.length;
      if (offset < 0 || !ids.every((id, i) => pattern.stops[i + offset] === id)) continue;
      for (const run of runs(net, pattern, offset, days, first - FERRY_MAX_LATE, first + FERRY_MATCH_WINDOW)) {
        const gap = Math.abs(run.start + run.profile[offset] * MINUTE - first);
        pairs.push({ key: run.key, gap, pattern, offset, trip, sameId: run.id === trip.trip });
      }
    }
  }
  const exact = pairs.filter((p) => p.sameId).sort((a, b) => a.gap - b.gap);
  const idsHold = exact.length > 0 && exact[Math.floor((exact.length - 1) / 2)].gap <= 5 * MINUTE;
  const list = idsHold ? exact : pairs.filter((p) => p.gap <= FERRY_MATCH_WINDOW).sort((a, b) => a.gap - b.gap);
  const usedTrips = new Set<string>();
  const usedKeys = new Set<string>();
  return list.filter((p) => {
    if (usedTrips.has(p.trip.trip) || usedKeys.has(p.key)) return false;
    usedTrips.add(p.trip.trip);
    usedKeys.add(p.key);
    return true;
  });
}

export function indexLive(net: Net, data: LiveData): LiveIndex {
  let path: LiveIndex["path"] = null;
  if (data.path) {
    path = new Map();
    for (const t of data.path) {
      const key = `path-${t.station}|${t.dir}`;
      if (!path.has(key)) path.set(key, []);
      path.get(key)!.push(t);
    }
    for (const list of path.values()) list.sort((a, b) => a.at - b.at);
  }

  const ferry: LiveIndex["ferry"] = new Map();
  const boatPattern: LiveIndex["boatPattern"] = new Map();
  if (data.ferry) {
    const reporting = new Set(data.ferry.boats.map((b) => b.id));
    for (const c of matchFerries(net, data.ferry.trips, data.at)) {
      const { trip: t, offset } = c;
      boatPattern.set(t.trip, c.pattern);
      ferry.set(c.key, {
        canceled: Boolean(t.canceled),
        live: Boolean(t.boat && reporting.has(t.boat)) && t.stops[0][1] - data.at < FERRY_LIVE_WINDOW,
        times: new Map(t.stops.map(([, at], i) => [i + offset, at])),
      });
    }
  }
  return { data, path, ferry, boatPattern };
}

/** Both Journal Square to 33rd Street services share one line on the signs. */
const lineGroup = (route: string) => (route === "ATW" ? "YEL" : route);

/** Departures from a stop between two times, soonest first. Live times replace scheduled ones. */
export function departures(net: Net, live: LiveIndex | null, stopId: string, from: number, to: number): Departure[] {
  const out: Departure[] = [];
  const calls = (net.calls.get(stopId) ?? []).filter(({ pattern, index }) => canBoard(pattern, index));
  if (!calls.length) return out;
  const days = daysBetween(net, from - 60 * MINUTE, to);
  const isPath = stopId.startsWith("path-");
  const handover = new Map<string, number>();

  if (isPath && live?.path) {
    for (const dir of ["ny", "nj"] as const) {
      for (const t of live.path.get(`${stopId}|${dir}`) ?? []) {
        const group = `${lineGroup(t.line)}|${dir}`;
        handover.set(group, Math.max(handover.get(group) ?? 0, t.at + PATH_HANDOVER));
        if (t.at < from || t.at > to) continue;
        const call = calls.find(({ pattern }) => pattern.route === t.line && pattern.dir === dir);
        if (!call) continue;
        out.push({
          key: `live.${t.line}.${dir}.${t.at}`, route: net.routes.get(t.line)!, pattern: call.pattern,
          index: call.index, at: t.at, live: true, profile: call.pattern.profiles[0],
        });
      }
    }
  }

  for (const { pattern, index } of calls) {
    const route = net.routes.get(pattern.route)!;
    // Look a little earlier too: a late boat may still be coming.
    const early = route.mode === "ferry" ? FERRY_MAX_LATE : 0;
    const start = Math.max(from - early, isPath ? (handover.get(`${lineGroup(pattern.route)}|${pattern.dir}`) ?? 0) : 0);
    for (const run of runs(net, pattern, index, days, start, to)) {
      const planned = run.start + run.profile[index] * MINUTE;
      const match = live?.ferry.get(run.key);
      const predicted = match?.times.get(index);
      // The feed sometimes predicts an early sailing. Boats wait for the posted time.
      const at = Math.max(predicted ?? 0, planned);
      if (at < from) continue;
      out.push({
        key: run.key, route, pattern, index, at, profile: run.profile, live: Boolean(match?.live && predicted),
        ...(match && predicted ? { times: match.times, late: Math.round((at - planned) / MINUTE) } : {}),
        ...(match?.canceled ? { canceled: true } : {}),
      });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

export function arrivalAt(d: Departure, index: number): number {
  const ride = (d.profile[index] - d.profile[d.index]) * MINUTE;
  const predicted = d.times?.get(index);
  // A late departure can outrun a stale arrival prediction, so never show less than most of the ride.
  return predicted ? Math.max(predicted, d.at + ride * 0.7) : d.at + ride;
}
