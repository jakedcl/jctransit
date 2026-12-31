import docks from "../client/data/docks.json";
import type { Alert, AlertsData, BikeData, LiveData, Place } from "../config/live.ts";
import { AREA } from "../config/network.ts";
import { readFeed } from "./gtfs-rt.ts";
import {
  parseBikes, parseFerry, parseFerryAlerts, parseNjtAlerts, parsePath, parsePathAlerts, parsePlaces,
} from "./parse.ts";
import { cached, get } from "./upstream.ts";

const PATH_TRAINS = "https://www.panynj.gov/bin/portauthority/ridepath.json";
const PATH_ALERTS = "https://www.panynj.gov/bin/portauthority/everbridge/incidents?status=All&department=Path";
const FERRY = "https://nywaterway.connexionz.net/rtt/public/utility/gtfsrealtime.aspx";
const NJT = "https://www.njtransit.com/rss";
const BIKES = "https://gbfs.lyft.com/gbfs/1.1/bkn/en/station_status.json";
const DOCK_IDS = new Set(docks.map(([id]) => id as string));
const PHOTON = "https://photon.komoot.io/api/";

const ferryFeed = async (name: string, ttl: number) =>
  readFeed(new Uint8Array(await (await get(`${FERRY}/${name}`, ttl)).arrayBuffer()));

/** One agency failing must not take the others down with it. */
async function orNull<T>(name: string, job: Promise<T>): Promise<T | null> {
  try {
    return await job;
  } catch (error) {
    console.error(`${name} failed`, error instanceof Error ? error.message : error);
    return null;
  }
}

async function live(): Promise<LiveData> {
  const [path, ferry] = await Promise.all([
    orNull("PATH trains", cached("path", 10_000, async () =>
      parsePath(await (await get(PATH_TRAINS, 10)).json(), Date.now()))),
    orNull("Ferries", cached("ferry", 10_000, async () => {
      const [trips, boats] = await Promise.all([ferryFeed("tripupdate2", 10), ferryFeed("vehicleposition", 10)]);
      return parseFerry(trips, boats, Date.now());
    })),
  ]);
  return { at: Date.now(), path, ferry };
}

/** NJ Transit posts the same notice several times. Keep the newest. */
function withoutRepeats(list: Alert[]): Alert[] {
  const newest = new Map<string, Alert>();
  for (const a of list) {
    const key = `${a.mode}|${a.text}`;
    if ((newest.get(key)?.at ?? -1) < (a.at ?? 0)) newest.set(key, a);
  }
  return [...newest.values()];
}

async function alerts(): Promise<AlertsData> {
  const sources: [Alert["mode"], () => Promise<Alert[]>][] = [
    ["path", async () => parsePathAlerts(await (await get(PATH_ALERTS, 60)).json())],
    ["ferry", async () => parseFerryAlerts(await ferryFeed("alert", 60))],
    ["rail", async () => parseNjtAlerts(await (await get(`${NJT}/LightRailAdvisories_feed.xml`, 60)).text(), "rail")],
    ["bus", async () => parseNjtAlerts(await (await get(`${NJT}/BusAdvisories_feed.xml`, 60)).text(), "bus")],
  ];
  const results = await Promise.all(
    sources.map(([mode, load]) => orNull(`${mode} alerts`, cached(`alerts-${mode}`, 60_000, load))),
  );
  return {
    at: Date.now(),
    alerts: withoutRepeats(results.flatMap((r) => r ?? [])),
    failed: sources.flatMap(([mode], i) => (results[i] ? [] : [mode])),
  };
}

const bikes = (): Promise<BikeData> =>
  cached("bikes", 60_000, async () => parseBikes(await (await get(BIKES, 60)).json(), DOCK_IDS));

async function places(q: string): Promise<Place[]> {
  const url = new URL(PHOTON);
  url.search = new URLSearchParams({
    q, limit: "8", lang: "en", lat: "40.728", lon: "-74.03",
    bbox: [AREA.west, AREA.south, AREA.east, AREA.north].join(","),
  }).toString();
  return cached(`places-${q}`, 3_600_000, async () => parsePlaces(await (await get(url.href, 86_400)).json()));
}

const json = (body: unknown, maxAge: number, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

export default {
  async fetch(request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Method not allowed" }, 0, 405);
    if (url.pathname === "/api/live") return json(await live(), 5);
    if (url.pathname === "/api/alerts") return json(await alerts(), 30);
    if (url.pathname === "/api/bikes") {
      const counts = await orNull("Citi Bike", bikes());
      return counts ? json(counts, 30) : json({ error: "Bike counts are unavailable" }, 0, 502);
    }
    if (url.pathname === "/api/places") {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80);
      if (q.length < 3) return json({ places: [] }, 60);
      const found = await orNull("Search", places(q));
      return found ? json({ places: found }, 3600) : json({ error: "Search is unavailable" }, 0, 502);
    }
    return json({ error: "Not found" }, 0, 404);
  },
} satisfies ExportedHandler;
