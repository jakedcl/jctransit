import type { Side } from "./network.ts";

/** The Worker's /api/live reply. Times are epoch milliseconds. */
export type PathTrain = {
  station: string;
  /** Route id: RED, GRE, BLU, YEL or ATW. */
  line: string;
  dir: Side;
  target: string;
  at: number;
};
export type FerryTrip = {
  trip: string;
  boat?: string;
  canceled?: boolean;
  /** [stop id, time] for each stop still ahead. */
  stops: [string, number][];
};
export type Boat = {
  id: string;
  name: string;
  lat: number;
  lon: number;
  bearing: number | null;
  trip: string | null;
  at: number;
};
/** The Worker's /api/bikes reply: [bikes, how many of them are electric, open docks] by dock id. */
export type BikeData = { at: number; docks: Record<string, [bikes: number, electric: number, spaces: number]> };
/** A feed that failed is null, so the app can say so instead of showing nothing. */
export type LiveData = {
  at: number;
  path: PathTrain[] | null;
  ferry: { trips: FerryTrip[]; boats: Boat[] } | null;
};

export type Alert = {
  id: string;
  mode: "path" | "ferry" | "rail" | "bus";
  /** Route ids it names; empty means the whole service. */
  routes: string[];
  text: string;
  at: number | null;
  url?: string;
};
export type AlertsData = { at: number; alerts: Alert[]; failed: Alert["mode"][] };
export type Place = { name: string; detail: string; lat: number; lon: number };
