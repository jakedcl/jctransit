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
};

export function buildNet(raw: RawNet): Net {
  const patterns = raw.patterns.map((p, id) => ({ ...p, id }));
  const calls: Net["calls"] = new Map();
  for (const pattern of patterns) {
    pattern.stops.forEach((stop, index) => {
      if (!calls.has(stop)) calls.set(stop, []);
      calls.get(stop)!.push({ pattern, index });
    });
  }
  return {
    firstDate: raw.firstDate, feeds: raw.feeds, services: raw.services, patterns, calls,
    stops: new Map(Object.entries(raw.stops).map(([id, s]) => [id, { id, ...s, side: sideOf(s.lat, s.lon) }])),
    routes: new Map(Object.entries(raw.routes).map(([id, r]) => [id, { id, ...r }])),
  };
}

export const canBoard = (p: Pattern, i: number) => i < p.stops.length - 1 && !p.noBoard?.includes(i);
export const canExit = (p: Pattern, i: number) => i > 0 && !p.noExit?.includes(i);

/** Direction riders at this stop care about. Light rail has none: it stays in New Jersey. */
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
