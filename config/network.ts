/** What the app covers. The build script, Worker and client all read this file. */

export type Mode = "path" | "ferry" | "rail" | "bus";
/** Everything the layers button can hide. */
export type Layer = Mode | "bike";
export type Side = "nj" | "ny";
export type Direction = Side | "local";

export const MODE_LABEL: Record<Mode, string> = {
  path: "PATH",
  ferry: "Ferry",
  rail: "Light Rail",
  bus: "Bus",
};

export const LAYER_LABEL: Record<Layer, string> = { ...MODE_LABEL, bike: "Citi Bike" };

export const TIME_ZONE = "America/New_York";

/** Ferry routes that touch Jersey City or Hoboken Terminal (NY Waterway route ids). */
export const FERRY_ROUTES = ["15", "16", "19", "23", "32", "45", "1623"];
/** Port Liberté lost its city funding and stops after December 31, 2026, so nobody needs a warning about it. */
export const ENDED_ROUTES = ["F32"];
/** NJ Transit buses between Jersey City or Hoboken and the Port Authority Bus Terminal. */
const NEW_YORK_BUSES = ["119", "123", "125", "126"];
/** The busiest NJ Transit buses that stay in New Jersey and feed PATH and the ferries. */
const LOCAL_BUSES = ["1", "10", "80", "81", "87"];
export const BUS_ROUTES = [...LOCAL_BUSES, ...NEW_YORK_BUSES];
export const RAIL_ROUTES = ["HBLR"];

/** Search and map area: Newark to the East Side, Bayonne to Fort Lee. */
export const AREA = { west: -74.2, south: 40.63, east: -73.92, north: 40.84 };
/** Where the app starts until the rider shares or sets a location. */
export const DEFAULT_PLACE = { lat: 40.71651, lon: -74.04888, label: "Grand St & Jersey Ave" };

/** Middle of the Hudson, south to north, as [lat, lon]. West of it is New Jersey. */
const RIVER: [number, number][] = [
  [40.6, -74.055],
  [40.66, -74.05],
  [40.7, -74.026],
  [40.715, -74.0235],
  [40.735, -74.0185],
  [40.76, -74.0105],
  [40.78, -73.9995],
  [40.8, -73.985],
  [40.85, -73.955],
  [40.9, -73.93],
];

export function sideOf(lat: number, lon: number): Side {
  if (lat <= RIVER[0][0]) return lon < RIVER[0][1] ? "nj" : "ny";
  for (let i = 1; i < RIVER.length; i++) {
    const [la, lo] = RIVER[i - 1];
    const [lb, lp] = RIVER[i];
    if (lat <= lb) return lon < lo + ((lat - la) / (lb - la)) * (lp - lo) ? "nj" : "ny";
  }
  return lon < RIVER[RIVER.length - 1][1] ? "nj" : "ny";
}
