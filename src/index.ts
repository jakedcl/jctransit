import docks from "../client/data/docks.json";
import { type DataInfo, dataProblems } from "../config/data.ts";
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
/** Written every day by .github/workflows/refresh.yml. */
const DATA = "https://raw.githubusercontent.com/jakedcl/jctransit/data";
/** Files in a dated or versioned folder never change. */
const DATA_FILE = /^(?:info\.json|[\w-]+\/(?:transit|shapes|docks|streets)\.json|streets-[0-9a-f]{8}\/-?\d+_-?\d+\.bin)$/;
/** A live feed that keeps answering with old news is as good as down. */
const FROZEN_MS = 5 * 60_000;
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
      if (Date.now() - Math.max(trips.at, boats.at) * 1000 > FROZEN_MS) throw new Error("Ferry feed has stopped updating");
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

const info = (): Promise<DataInfo> => cached("info", 300_000, async () => (await get(`${DATA}/info.json`, 300)).json());

/** Today's list of docks, or the one the app was built with. */
const dockIds = async (): Promise<Set<string>> => {
  const list = await orNull("Dock list", cached("docks", 3_600_000, async () => {
    const { folder } = await info();
    return (await get(`${DATA}/${folder}/docks.json`, 86_400)).json() as Promise<typeof docks>;
  }));
  return new Set((list ?? docks).map(([id]) => id as string));
};

const bikes = (): Promise<BikeData> =>
  cached("bikes", 60_000, async () => {
    const [ids, counts] = await Promise.all([dockIds(), get(BIKES, 60).then((r) => r.json())]);
    return parseBikes(counts as Parameters<typeof parseBikes>[0], ids);
  });

/** Everything that has gone old or quiet, in words. An uptime monitor watches this. */
async function health(): Promise<string[]> {
  const [data, now, counts] = await Promise.all([orNull("Published data", info()), live(), orNull("Citi Bike", bikes())]);
  return [
    ...(data ? dataProblems(data, Date.now()) : ["Published schedules can't be reached"]),
    ...(now.path ? [] : ["PATH live times are down"]),
    ...(now.ferry ? [] : ["Ferry live times are down"]),
    ...(counts && Date.now() - counts.at < 3 * FROZEN_MS ? [] : ["Citi Bike counts are down"]),
  ];
}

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
    if (url.pathname.startsWith("/api/data/")) {
      const file = url.pathname.slice("/api/data/".length);
      if (!DATA_FILE.test(file)) return json({ error: "Not found" }, 0, 404);
      const latest = file === "info.json";
      const found = await orNull(`Data ${file}`, get(`${DATA}/${file}`, latest ? 300 : 86_400));
      if (!found) return json({ error: "That file is unavailable" }, 0, 502);
      return new Response(found.body, {
        headers: {
          "Content-Type": file.endsWith(".json") ? "application/json" : "application/octet-stream",
          "Cache-Control": latest ? "public, max-age=300" : "public, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (url.pathname === "/api/health") {
      const problems = await health();
      return json({ ok: !problems.length, problems }, 0, problems.length ? 503 : 200);
    }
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
