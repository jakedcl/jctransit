import type { Direction, Mode, Side } from "@config/network";
import { sideOf } from "@config/network";
import { meters, type Point } from "./geo";

export type Stop = Point & { id: string; name: string; mode: Mode; side: Side };
export type Route = { id: string; mode: Mode; name: string; short: string; color: string; text: string };
export type Pattern = {
  id: number; route: string; dir: Direction; sign: string; stops: string[];
  profiles: number[][]; trips: [service: number, start: number, profile: number, id?: string][];
  noBoard?: number[]; noExit?: number[];
};
export type RawNet = {
  firstDate: string;
  feeds: Record<Mode, { through: string }>;
  stops: Record<string, { name: string; lat: number; lon: number; mode: Mode }>;
  routes: Record<string, Omit<Route, "id">>;
  services: string[];
  patterns: Omit<Pattern, "id">[];
};
export type Net = {
  firstDate: string;
  feeds: RawNet["feeds"];
  stops: Map<string, Stop>;
  routes: Map<string, Route>;
  services: string[];
  patterns: Pattern[];
  /** Every pattern that calls at a stop, with its position in that pattern. */
  calls: Map<string, { pattern: Pattern; index: number }[]>;
  /** The PATH station or ferry dock a short walk from each New Jersey stop that has one. */
  crossings: Map<string, Stop>;
};

/** How far a stop can be from a PATH station or ferry dock and still count as serving it. */
const CROSSING_WALK = 350;

export function buildNet(raw: RawNet): Net {
  const patterns = raw.patterns.map((p, id) => ({ ...p, id }));
  const calls: Net["calls"] = new Map();
  for (const pattern of patterns) {
    pattern.stops.forEach((stop, index) => {
      if (!calls.has(stop)) calls.set(stop, []);
      calls.get(stop)!.push({ pattern, index });
    });
  }
  const stops = new Map<string, Stop>(Object.entries(raw.stops).map(([id, s]) => [id, { id, ...s, side: sideOf(s.lat, s.lon) }]));
  const docks = [...stops.values()].filter((s) => s.side === "nj" && (s.mode === "path" || s.mode === "ferry"));
  const crossings: Net["crossings"] = new Map();
  for (const s of stops.values()) {
    const near = docks.filter((d) => s.side === "nj" && meters(s, d) <= CROSSING_WALK);
    // PATH runs far more often, so it wins where there's a dock too.
    const best = near.find((d) => d.mode === "path") ?? near[0];
    if (best) crossings.set(s.id, best);
  }
  return {
    firstDate: raw.firstDate, feeds: raw.feeds, services: raw.services, patterns, calls, stops, crossings,
    routes: new Map(Object.entries(raw.routes).map(([id, r]) => [id, { id, ...r }])),
  };
}

export const canBoard = (p: Pattern, i: number) => i < p.stops.length - 1 && !p.noBoard?.includes(i);
export const canExit = (p: Pattern, i: number) => i > 0 && !p.noExit?.includes(i);

/**
 * The first PATH station a trip reaches after a stop, or the first ferry dock if it never
 * reaches PATH. Nothing if the stop is already at one: nobody there needs a ride to it.
 */
export function connectionAfter(net: Net, p: Pattern, index: number): Stop | undefined {
  if (net.crossings.has(p.stops[index])) return undefined;
  const reached = p.stops.flatMap((id, i) => (i > index && canExit(p, i) && net.crossings.get(id)) || []);
  return reached.find((s) => s.mode === "path") ?? reached[0];
}

/** About half a mile, in degrees of longitude. */
const BACKTRACK = 0.01;

function connectionRailIndex(net: Net, p: Pattern, index: number, connection: Stop): number {
  for (let i = index + 1; i < p.stops.length; i++) {
    if (!canExit(p, i)) continue;
    if (net.crossings.get(p.stops[i])?.id === connection.id) return i;
  }
  return -1;
}

/**
 * First PATH or ferry reached on this local trip, but only if the vehicle keeps heading
 * toward it and does not run on past it into New Jersey.
 */
export function localConnection(net: Net, from: Point, dir: Side, p: Pattern, index: number): Stop | undefined {
  const connection = connectionAfter(net, p, index);
  if (!connection) return undefined;
  const towardNy = dir === "ny";
  if (towardNy ? !headsToNewYork(net, from, connection) : !headsToJerseyCity(net, from, connection)) return undefined;
  const cross = connectionRailIndex(net, p, index, connection);
  if (cross < 0) return undefined;
  const board = net.stops.get(p.stops[index])!;
  const atCross = net.stops.get(p.stops[cross])!;
  const end = net.stops.get(p.stops.at(-1)!)!;
  if (towardNy) {
    if (atCross.lon < board.lon - BACKTRACK || end.lon < atCross.lon - BACKTRACK) return undefined;
  } else if (atCross.lon > board.lon + BACKTRACK || end.lon > atCross.lon + BACKTRACK) return undefined;
  return connection;
}

/** False for a ride west, away from New York, past the PATH station nearest the rider. */
export function headsToNewYork(net: Net, from: Point, connection: Stop): boolean {
  const [closest] = nearest(net, from, Infinity, (s) => s.mode === "path" && s.side === "nj");
  return !closest || connection.lon >= closest.stop.lon - BACKTRACK;
}

/** False for a ride east, away from Jersey, past the PATH station nearest the rider. */
export function headsToJerseyCity(net: Net, from: Point, connection: Stop): boolean {
  const [closest] = nearest(net, from, Infinity, (s) => s.mode === "path" && s.side === "nj");
  return !closest || connection.lon <= closest.stop.lon + BACKTRACK;
}

/** Direction riders at this stop care about. Light rail and local buses have none: they stay in New Jersey. */
export function servesDirection(net: Net, stopId: string, dir: Side): boolean {
  return (net.calls.get(stopId) ?? []).some(
    ({ pattern, index }) => canBoard(pattern, index) && (pattern.dir === dir || pattern.dir === "local"),
  );
}

export function nearest(net: Net, from: Point, limit: number, keep: (s: Stop) => boolean) {
  return [...net.stops.values()]
    .filter(keep)
    .map((stop) => ({ stop, distance: meters(from, stop) }))
    .filter((s) => s.distance <= limit)
    .sort((a, b) => a.distance - b.distance);
}

const SOON = 14;
/** The last day a route runs, when its schedule stops within two weeks. "20261231", or nothing. */
export function endsSoon(net: Net, route: string, today: string): string | undefined {
  const last = Math.max(-1, ...net.patterns.filter((p) => p.route === route).flatMap((p) => p.trips.map(([s]) => net.services[s].lastIndexOf("1"))));
  if (last < 0) return undefined;
  const noon = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6), 12);
  const end = noon(net.firstDate) + last * 86_400_000;
  return end - noon(today) < SOON * 86_400_000 ? new Date(end).toISOString().slice(0, 10) : undefined;
}
