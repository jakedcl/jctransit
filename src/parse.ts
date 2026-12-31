import type { Alert, BikeData, Boat, FerryTrip, PathTrain, Place } from "../config/live.ts";
import { AREA, BUS_ROUTES, FERRY_ROUTES } from "../config/network.ts";
import type { RtFeed } from "./gtfs-rt.ts";

/** A station sign that hasn't updated in this long is not live. */
const PATH_STALE_MS = 5 * 60_000;
const BOAT_STALE_MS = 5 * 60_000;

type RidePath = {
  results?: {
    consideredStation: string;
    destinations?: {
      label: string;
      messages?: {
        target: string; secondsToArrival: string; lineColor: string; headSign: string; lastUpdated: string;
      }[];
    }[];
  }[];
};

const LINE_BY_COLOR: Record<string, string> = { D93A30: "RED", "65C100": "GRE", "4D92FB": "BLU", FF9900: "YEL" };

export function parsePath(json: RidePath, now: number): PathTrain[] {
  if (!Array.isArray(json.results)) throw new Error("Unexpected PATH reply");
  const trains: PathTrain[] = [];
  let [signs, current] = [0, 0];
  for (const { consideredStation: station, destinations = [] } of json.results) {
    for (const { label, messages = [] } of destinations) {
      for (const m of messages) {
        const updated = Date.parse(m.lastUpdated);
        const seconds = Number(m.secondsToArrival);
        signs++;
        if (now - updated <= PATH_STALE_MS) current++;
        if (!Number.isFinite(updated) || !Number.isFinite(seconds) || now - updated > PATH_STALE_MS) continue;
        const colors = m.lineColor.toUpperCase().split(",");
        const line = colors.length > 1 || /via hob/i.test(m.headSign) ? "ATW" : LINE_BY_COLOR[colors[0]];
        if (!line) continue;
        trains.push({
          station, line, dir: label === "ToNY" ? "ny" : "nj", target: m.target, at: updated + seconds * 1000,
        });
      }
    }
  }
  // One quiet station is normal. All of them means the feed has frozen.
  if (signs && !current) throw new Error("PATH feed has stopped updating");
  return trains;
}

export function parseFerry(trips: RtFeed, vehicles: RtFeed, now: number): { trips: FerryTrip[]; boats: Boat[] } {
  return {
    trips: trips.trips.map((t) => ({
      trip: t.trip,
      ...(t.boat ? { boat: t.boat } : {}),
      ...(t.canceled ? { canceled: true } : {}),
      stops: t.stops.filter((s) => s.time && !s.skipped).map((s) => [s.stopId, s.time * 1000]),
    })),
    boats: vehicles.vehicles
      .filter((v) => v.lat && now - v.at * 1000 < BOAT_STALE_MS)
      .map((v) => ({
        id: v.id, name: v.name, lat: Number(v.lat.toFixed(5)), lon: Number(v.lon.toFixed(5)),
        bearing: v.bearing === null ? null : Math.round(v.bearing), trip: v.trip || null, at: v.at * 1000,
      })),
  };
}

type Incidents = {
  data?: { CreatedDate?: string; ModifiedDate?: string; incidentMessage?: { subject?: string; preMessage?: string } }[];
};

const PATH_WORDS: [RegExp, string][] = [
  [/^\d{1,2}:\d\d [AP]M:\s*/, ""],
  [/\b(NWK-WTC|WTC-NWK)\b/g, "Newark–World Trade Center"],
  [/\b(HOB-WTC|WTC-HOB)\b/g, "Hoboken–World Trade Center"],
  [/\b(HOB-33|33-HOB)\b/g, "Hoboken–33rd St"],
  [/\b(JSQ-33|33-JSQ)\b/g, "Journal Square–33rd St"],
  [/\bNWPT\b/g, "Newport"], [/\bHOB\b/g, "Hoboken"], [/\bCHRS\b/g, "Christopher"], [/\bJSQ\b/g, "Journal Square"],
  [/\bEXPL?\b/g, "Exchange Place"], [/\bGRV\b/g, "Grove"], [/\bNWK\b/g, "Newark"], [/\bHAR\b/g, "Harrison"],
  [/\bWTC\b/g, "World Trade Center"],
];

/** PATH writes "JSQ-33 delayed btwn NWPT". Spell out its lines and stations. */
export const spellOutPath = (text: string) => PATH_WORDS.reduce((t, [from, to]) => t.replace(from, to), text);

export function parsePathAlerts(json: Incidents): Alert[] {
  if (!Array.isArray(json.data)) throw new Error("Unexpected PATH alerts reply");
  return json.data.flatMap((d, i) => {
    const text = (d.incidentMessage?.preMessage ?? "").replace(/\s+/g, " ").trim();
    if (!text) return [];
    const at = Number(d.ModifiedDate ?? d.CreatedDate) || null;
    const routes = [
      /NWK-WTC|WTC-NWK/.test(text) && "RED",
      /HOB-WTC|WTC-HOB/.test(text) && "GRE",
      /HOB-33|33-HOB/.test(text) && "BLU",
      /JSQ-33|33-JSQ/.test(text) && "YEL",
    ].filter((r): r is string => Boolean(r));
    return [{ id: `path-${at ?? i}-${i}`, mode: "path" as const, routes, text: spellOutPath(text), at }];
  });
}

export function parseFerryAlerts(feed: RtFeed): Alert[] {
  return feed.alerts.flatMap((a) => {
    if (a.routes.length && !a.routes.some((r) => FERRY_ROUTES.includes(r))) return [];
    const text = [a.header, a.description].filter(Boolean).join(". ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!text) return [];
    return [{
      id: `ferry-${a.id}`, mode: "ferry" as const, routes: a.routes.map((r) => `F${r}`), text, at: null,
      ...(a.url.startsWith("https://") ? { url: a.url } : {}),
    }];
  });
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plain = (s: string) =>
  s.replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m)
    .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** Minutes New York is behind UTC on a date: 300 in winter, 240 in summer. */
function newYorkOffset(utc: number): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" })
    .formatToParts(utc).find((p) => p.type === "timeZoneName")?.value;
  return -Number(name?.replace("GMT", "") || -5) * 60;
}

/** "Dec 30, 2026 02:48:42 PM", in New York time. */
export function parseNjtDate(value: string): number | null {
  const utc = Date.parse(`${value} UTC`);
  return Number.isFinite(utc) ? utc + newYorkOffset(utc) * 60_000 : null;
}

export function parseNjtAlerts(xml: string, mode: "rail" | "bus"): Alert[] {
  if (!xml.includes("<rss")) throw new Error("Unexpected NJ Transit reply");
  const alerts = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]): Alert[] => {
    const tag = (name: string) => plain(item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? "");
    const text = tag("description");
    const url = tag("link");
    let routes: string[];
    if (mode === "bus") {
      // Titles read "BUS 119 - Dec 30, 2026 02:48:42 PM". The text isn't searched: "January 1" isn't the 1 bus.
      const named: string[] = tag("title").match(/^BUS ([\d, ]+)/)?.[1].match(/\d+/g) ?? [];
      routes = BUS_ROUTES.filter((r) => named.includes(r));
      if (!routes.length) return [];
    } else {
      // The light rail feed also covers Newark and the River Line.
      if (!text || /newark light rail|river ?line/i.test(text)) return [];
      routes = ["HBLR"];
    }
    return [{
      id: `${mode}-${url || text}`, mode, routes, text, at: parseNjtDate(tag("pubDate")),
      ...(url.startsWith("https://") ? { url } : {}),
    }];
  });
  // NJ Transit posts a copy of each bus alert for every route it affects.
  const byText = new Map<string, Alert>();
  for (const a of alerts) {
    const same = byText.get(a.text);
    if (!same) byText.set(a.text, a);
    // Keep the newest copy, with the routes from all of them.
    else byText.set(a.text, { ...((a.at ?? 0) > (same.at ?? 0) ? a : same), routes: [...new Set([...same.routes, ...a.routes])] });
  }
  return [...byText.values()];
}

const DOCK_STALE_S = 3600;

type DockStatus = {
  station_id: string; num_bikes_available: number; num_ebikes_available?: number; num_docks_available: number;
  is_installed: number; is_renting: number; is_returning: number; last_reported: number;
};

/** Live counts for the docks the app shows. A dock that is out of service or has gone quiet is left out. */
export function parseBikes(json: { last_updated?: number; data?: { stations?: DockStatus[] } }, ids: Set<string>): BikeData {
  const { last_updated: updated, data } = json;
  if (!updated || !Array.isArray(data?.stations)) throw new Error("Unexpected Citi Bike reply");
  const docks: BikeData["docks"] = {};
  for (const s of data.stations) {
    if (!ids.has(s.station_id) || !s.is_installed || updated - s.last_reported > DOCK_STALE_S) continue;
    docks[s.station_id] = [
      s.is_renting ? s.num_bikes_available : 0, s.is_renting ? (s.num_ebikes_available ?? 0) : 0, s.is_returning ? s.num_docks_available : 0,
    ];
  }
  return { at: updated * 1000, docks };
}

type Photon = {
  features?: {
    geometry: { coordinates: [number, number] };
    properties: { name?: string; housenumber?: string; street?: string; city?: string; district?: string; state?: string };
  }[];
};

export function parsePlaces(json: Photon): Place[] {
  if (!Array.isArray(json.features)) throw new Error("Unexpected search reply");
  const seen = new Set<string>();
  return json.features.flatMap(({ geometry, properties: p }) => {
    const [lon, lat] = geometry.coordinates;
    const address = [p.housenumber, p.street].filter(Boolean).join(" ");
    const name = p.name ?? address;
    if (!name || lon < AREA.west || lon > AREA.east || lat < AREA.south || lat > AREA.north) return [];
    const city = p.city === "New York" ? (p.district ?? "New York") : (p.city ?? p.district);
    const detail = [p.name && address !== p.name ? address : "", city].filter(Boolean).join(", ");
    const key = `${name}|${detail}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ name, detail, lat, lon }];
  });
}
