/**
 * Downloads the public GTFS schedules and writes client/data/transit.json (stops, routes,
 * trips), client/data/shapes.json (map lines) and client/data/docks.json (Citi Bike docks).
 * Run: npm run data:build
 * An agency whose download fails or looks wrong keeps its last good schedule, so it can't
 * hold up the others. client/data/info.json lists anything that needs a person.
 * GTFS_DIR=<dir> reads already-unzipped feeds from <dir>/{path,njtrail,njtbus,nyw} instead.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA_FORMAT } from "../config/data.ts";
import { BUS_ROUTES, ENDED_ROUTES, FERRY_ROUTES, RAIL_ROUTES, sideOf } from "../config/network.ts";
import { readAll, readCsv } from "./csv.mjs";
import { carryOver, endDates, runningOut } from "./freshness.mjs";
import { meters, round5, simplify } from "./geometry.mjs";

const ROOT = join(import.meta.dirname, "..");
const DAYS = 180;
const FEEDS = {
  path: "https://www.panynj.gov/content/dam/path/gtfs/PATH_GTFS.zip",
  njtrail: "https://www.njtransit.com/rail_data.zip",
  njtbus: "https://www.njtransit.com/bus_data.zip",
  nyw: "https://nywaterway.connexionz.net/rtt/public/resource/gtfs.zip",
};
const PATH_CODES = {
  Newark: "NWK", Harrison: "HAR", "Journal Square": "JSQ", "Grove Street": "GRV",
  "Exchange Place": "EXP", "World Trade Center": "WTC", Newport: "NEW", Hoboken: "HOB",
  "Christopher Street": "CHR", "9th Street": "09S", "14th Street": "14S", "23rd Street": "23S",
  "33rd Street": "33S",
};
const PATH_LINES = {
  RED: "Newark – World Trade Center", GRE: "Hoboken – World Trade Center",
  BLU: "Hoboken – 33rd Street", YEL: "Journal Square – 33rd Street",
  ATW: "Journal Square – 33rd Street via Hoboken",
};
const FERRY_NAMES = {
  15: "Hoboken – Pier 11 / Wall St", 16: "Hoboken – Brookfield Place",
  19: "Paulus Hook & Hoboken – Midtown", 23: "Paulus Hook – Brookfield Place",
  32: "Port Liberté – Pier 11 / Wall St", 45: "Liberty Harbor & Paulus Hook – Pier 11 / Wall St",
  1623: "Hoboken & Paulus Hook – Brookfield Place",
};
const BUS_NAMES = {
  1: "Newark – Jersey City", 10: "Bayonne – Journal Square",
  80: "Greenville – Journal Square & Exchange Place", 81: "Bayonne – Exchange Place",
  87: "Greenville – Journal Square & Hoboken",
  119: "Bayonne & Jersey City – New York", 123: "Jersey City Heights – New York",
  125: "Journal Square – New York", 126: "Hoboken – New York",
};

const dir = process.env.GTFS_DIR ?? mkdtempSync(join(tmpdir(), "jctransit-"));
async function retry(job) {
  for (let tries = 1; ; tries++) {
    try {
      return await job();
    } catch (error) {
      if (tries === 3) throw error;
      await new Promise((done) => setTimeout(done, tries * 5000));
    }
  }
}
async function download(name) {
  if (process.env.GTFS_DIR) return;
  await retry(async () => {
    const res = await fetch(FEEDS[name], { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(180_000) });
    if (!res.ok) throw new Error(`${FEEDS[name]} returned ${res.status}`);
    const zip = join(dir, `${name}.zip`);
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    mkdirSync(join(dir, name), { recursive: true });
    execFileSync("unzip", ["-qo", zip, "-d", join(dir, name)]);
  });
  console.log(`Downloaded ${name}`);
}

const compact = (d) => d.toISOString().slice(0, 10).replaceAll("-", "");
const today = new Date(
  `${new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date())}T12:00:00Z`,
);
/** Starts yesterday: trips after midnight belong to the day before. */
const DATES = Array.from({ length: DAYS }, (_, i) => new Date(today.getTime() + (i - 1) * 86_400_000));
const DATE_KEYS = DATES.map(compact);
const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const seconds = (hms) => {
  const [h, m, s] = hms.split(":").map(Number);
  return h * 3600 + m * 60 + (s || 0);
};

function busStopName(raw) {
  const text = raw.replace(/#$/, "").replace(/ \d+'\s*[NSEW]+ of /i, " near ").replace(/(\d) th\b/i, "$1th")
    .replace(/\s+/g, " ").trim().toLowerCase()
    .replace(/(^|[\s/(.'-])([a-z])/g, (_, a, b) => a + b.toUpperCase())
    .replace(/'S\b/g, "'s").replace(/\bAt\b/g, "at").replace(/\bOf\b/g, "of")
    .replace(/\bJfk\b/g, "JFK").replace(/\bMlk\b/g, "MLK").replace(/\bNj\b/g, "NJ")
    .replace(/\bBtw\b/g, "between").replace(/\bMcadoo\b/g, "McAdoo").replace(" Lane 6", "")
    .replace("Transportation Center", "Transit Center");
  return text.startsWith("Port Authority") ? "Port Authority Bus Terminal" : text;
}

function railStopName(raw) {
  const text = busStopName(raw).replace(/ (Light Rail|Hblr) Sta(tion)?$/i, "").replace("Park-Ride", "Park");
  return text.replace(/ Avenue$/, " Av").replace(/ Ave$/, " Av").replace(/ Street$/, " St")
    .replace(/ Boulevard$/, " Blvd").replace(/ Drive$/, " Dr");
}

const net = { stops: {}, routes: {}, services: [], patterns: [] };
const shapes = { type: "FeatureCollection", features: [] };
const feeds = {};
const problems = [];
const previous = (name) => {
  const file = join(ROOT, `client/data/${name}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};
const [oldNet, oldShapes, oldDocks] = ["transit", "shapes", "docks"].map(previous);
/** Fewer trips than this means the feed lost its data. */
const MINIMUM = { path: 500, ferry: 100, rail: 200, bus: 500 };

/** Adds one agency. If anything goes wrong, puts back the schedule it had before. */
async function agency(mode, feed, add) {
  const before = { services: net.services.length, patterns: net.patterns.length, shapes: shapes.features.length };
  try {
    await download(feed);
    await add();
    const trips = net.patterns.slice(before.patterns).reduce((n, p) => n + p.trips.length, 0);
    if (trips < MINIMUM[mode]) throw new Error(`only ${trips} trips; expected at least ${MINIMUM[mode]}`);
    console.log(`${mode}: ${trips} trips, through ${feeds[mode].through}`);
  } catch (error) {
    console.error(`${mode} failed:`, error);
    net.services.length = before.services;
    net.patterns.length = before.patterns;
    shapes.features.length = before.shapes;
    for (const part of [net.stops, net.routes]) for (const id of Object.keys(part)) if (part[id].mode === mode) delete part[id];
    if (!oldNet || !oldShapes) throw error;
    carryOver(oldNet, net, mode, compact(DATES[0]));
    shapes.features.push(...oldShapes.features.filter((f) => f.properties.mode === mode));
    feeds[mode] = oldNet.feeds[mode];
    problems.push(`The new ${mode} schedule didn't load, so the app is using the last good one, from ${feeds[mode].checked ?? "an earlier build"}. Error: ${error.message}`);
  }
}

async function readServices(dir, prefix) {
  const active = new Map();
  const days = (id) => {
    if (!active.has(id)) active.set(id, new Set());
    return active.get(id);
  };
  let last = "";
  if (existsSync(join(dir, "calendar.txt"))) {
    for (const r of await readAll(join(dir, "calendar.txt"))) {
      if (r.end_date > last) last = r.end_date;
      DATES.forEach((d, i) => {
        const key = DATE_KEYS[i];
        if (key >= r.start_date && key <= r.end_date && r[DAY_NAMES[d.getUTCDay()]] === "1") days(r.service_id).add(i);
      });
    }
  }
  for (const r of await readAll(join(dir, "calendar_dates.txt"))) {
    if (r.exception_type === "1" && r.date > last) last = r.date;
    const i = DATE_KEYS.indexOf(r.date);
    if (i < 0) continue;
    if (r.exception_type === "1") days(r.service_id).add(i);
    else days(r.service_id).delete(i);
  }
  feeds[prefix] = { through: `${last.slice(0, 4)}-${last.slice(4, 6)}-${last.slice(6)}`, checked: today.toISOString().slice(0, 10) };
  const index = new Map();
  return (id) => {
    const set = active.get(id);
    if (!set?.size) return -1;
    if (!index.has(id)) {
      index.set(id, net.services.length);
      net.services.push(DATE_KEYS.map((_, i) => (set.has(i) ? "1" : "0")).join("").replace(/0+$/, ""));
    }
    return index.get(id);
  };
}

/**
 * Trips with the same route and stops share a pattern. Trips in a pattern with the same
 * minutes between stops share a profile.
 */
async function addFeed({ dir, mode, prefix, routes, stopId, stopName, keepTrip = () => true, headsign }) {
  const serviceOf = await readServices(dir, mode);
  const routeOf = new Map();
  for (const r of await readAll(join(dir, "routes.txt"))) {
    const def = routes(r);
    if (!def) continue;
    routeOf.set(r.route_id, def.id);
    net.routes[def.id] = { mode, ...def, id: undefined };
  }
  const trips = new Map();
  for (const r of await readAll(join(dir, "trips.txt"))) {
    if (!routeOf.has(r.route_id) || !keepTrip(r)) continue;
    const service = serviceOf(r.service_id);
    if (service >= 0) trips.set(r.trip_id, { row: r, route: routeOf.get(r.route_id), service, times: [] });
  }
  for await (const r of readCsv(join(dir, "stop_times.txt"))) {
    trips.get(r.trip_id)?.times.push([
      Number(r.stop_sequence), r.stop_id, seconds(r.departure_time || r.arrival_time),
      r.pickup_type === "1", r.drop_off_type === "1",
    ]);
  }
  const stopRows = new Map((await readAll(join(dir, "stops.txt"))).map((r) => [r.stop_id, r]));
  const patterns = new Map();
  const shapeUse = new Map();
  for (const trip of trips.values()) {
    trip.times.sort((a, b) => a[0] - b[0]);
    const stops = [];
    for (const t of trip.times) {
      const row = stopRows.get(t[1]);
      const id = `${prefix}-${stopId(row)}`;
      if (stops.at(-1)?.id === id) continue;
      net.stops[id] ??= {
        name: stopName(row), lat: Number(Number(row.stop_lat).toFixed(5)),
        lon: Number(Number(row.stop_lon).toFixed(5)), mode,
      };
      stops.push({ id, at: t[2], noBoard: t[3], noExit: t[4] });
    }
    if (stops.length < 2) continue;
    const ids = stops.map((s) => s.id);
    const noBoard = stops.flatMap((s, i) => (s.noBoard ? [i] : []));
    const noExit = stops.flatMap((s, i) => (s.noExit ? [i] : []));
    const sign = headsign(trip.row, net.stops[ids.at(-1)].name);
    const key = JSON.stringify([trip.route, ids, noBoard, noExit, sign]);
    let p = patterns.get(key);
    if (!p) {
      const a = net.stops[ids[0]];
      const b = net.stops[ids.at(-1)];
      const from = sideOf(a.lat, a.lon);
      const to = sideOf(b.lat, b.lon);
      // A PATH train that turns back inside New Jersey still runs toward or away from New York.
      const dir = from !== to ? to : mode === "path" ? (b.lon > a.lon ? "ny" : "nj") : "local";
      p = { route: trip.route, dir, sign, stops: ids, profiles: [], trips: [], seen: new Map() };
      if (noBoard.length) p.noBoard = noBoard;
      if (noExit.length) p.noExit = noExit;
      patterns.set(key, p);
    }
    const start = Math.floor(stops[0].at / 60);
    const profile = stops.map((s) => Math.floor(s.at / 60) - start);
    const pk = profile.join();
    if (!p.seen.has(pk)) {
      p.seen.set(pk, p.profiles.length);
      p.profiles.push(profile);
    }
    // Ferry trip ids link the schedule to the live feed.
    p.trips.push([trip.service, start, p.seen.get(pk), ...(mode === "ferry" ? [trip.row.trip_id] : [])]);
    if (trip.row.shape_id) {
      const uses = shapeUse.get(trip.route) ?? new Map();
      uses.set(trip.row.shape_id, { count: (uses.get(trip.row.shape_id)?.count ?? 0) + 1, dir: p.dir });
      shapeUse.set(trip.route, uses);
    }
  }
  for (const p of patterns.values()) {
    delete p.seen;
    p.trips.sort((a, b) => a[1] - b[1]);
    net.patterns.push(p);
  }
  return shapeUse;
}

/** Adds each shape that covers ground the route's earlier shapes don't, most used first. */
async function addShapes(dir, mode, shapeUse, tolerance) {
  const wanted = new Set([...shapeUse.values()].flatMap((m) => [...m.keys()]));
  const points = new Map();
  for await (const r of readCsv(join(dir, "shapes.txt"))) {
    if (!wanted.has(r.shape_id)) continue;
    if (!points.has(r.shape_id)) points.set(r.shape_id, []);
    points.get(r.shape_id).push([Number(r.shape_pt_sequence), Number(r.shape_pt_lon), Number(r.shape_pt_lat)]);
  }
  for (const [route, uses] of shapeUse) {
    const kept = [];
    for (const [id] of [...uses].sort((a, b) => b[1].count - a[1].count)) {
      const line = points.get(id)?.sort((a, b) => a[0] - b[0]).map((p) => [p[1], p[2]]);
      if (!line || line.length < 2) continue;
      const covered = (p) => kept.some((k) => k.some((q) => meters(p, q) < 45));
      const fresh = line.filter((p) => !covered(p)).length / line.length;
      if (kept.length && fresh < 0.04) continue;
      kept.push(line);
      shapes.features.push({
        type: "Feature",
        properties: { route, mode },
        geometry: { type: "LineString", coordinates: simplify(line, tolerance).map(round5) },
      });
    }
  }
}

/** Jersey City and Hoboken docks as [id, name, lat, lon]. Live counts come from the Worker. */
async function bikeDocks() {
  const res = await fetch("https://gbfs.lyft.com/gbfs/1.1/bkn/en/station_information.json");
  if (!res.ok) throw new Error(`Citi Bike returned ${res.status}`);
  const docks = (await res.json()).data.stations
    // Their short names start with JC or HB. New York's are numbers.
    .filter((s) => /^(JC|HB)/.test(s.short_name))
    .map((s) => [s.station_id, s.name.trim(), Number(s.lat.toFixed(5)), Number(s.lon.toFixed(5))])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
  if (docks.length < 50) throw new Error(`Only ${docks.length} Citi Bike docks; expected at least 50`);
  console.log(`bikes: ${docks.length} docks`);
  return docks;
}

const docks = await retry(bikeDocks).catch((error) => {
  if (!oldDocks) throw error;
  problems.push(`The Citi Bike dock list didn't load, so the app is using the last good one. Error: ${error.message}`);
  return oldDocks;
});

await agency("path", "path", async () => {
await addFeed({
  dir: join(dir, "path"), mode: "path", prefix: "path",
  routes: (r) => PATH_LINES[r.route_id] && {
    id: r.route_id, name: PATH_LINES[r.route_id], short: "PATH",
    color: `#${r.route_color}`, text: r.route_id === "RED" ? "#ffffff" : "#17191c",
  },
  stopId: (s) => PATH_CODES[s.stop_name],
  stopName: (s) => s.stop_name,
  headsign: (r, last) => (r.route_id === "ATW" ? `${last} via Hoboken` : last),
});
if (Object.keys(net.stops).some((id) => id.endsWith("undefined"))) throw new Error("A PATH station name is not in PATH_CODES");
const LINE_ORDER = ["RED", "GRE", "YEL", "BLU"];
const PATH_TRACKS = {
  "NWK-HAR": ["RED"], "HAR-JSQ": ["RED"], "JSQ-GRV": ["RED", "YEL"], "GRV-EXP": ["RED"],
  "EXP-WTC": ["RED", "GRE"], "GRV-NEW": ["YEL"], "NEW-CHR": ["YEL"], "CHR-09S": ["YEL", "BLU"],
  "09S-14S": ["YEL", "BLU"], "14S-23S": ["YEL", "BLU"], "23S-33S": ["YEL", "BLU"],
  "HOB-NEW": ["GRE"], "NEW-EXP": ["GRE"], "HOB-CHR": ["BLU"],
};
const segments = JSON.parse(readFileSync(join(ROOT, "scripts/path-segments.json"), "utf8"));
for (const [pair, lines] of Object.entries(PATH_TRACKS)) {
  [...lines].sort((a, b) => LINE_ORDER.indexOf(a) - LINE_ORDER.indexOf(b)).forEach((route, i) => {
    shapes.features.push({
      type: "Feature",
      properties: { route, mode: "path", pair, offset: i - (lines.length - 1) / 2 },
      geometry: { type: "LineString", coordinates: segments[pair] },
    });
  });
}
});

await agency("ferry", "nyw", async () => {
await addFeed({
  dir: join(dir, "nyw"), mode: "ferry", prefix: "ferry",
  routes: (r) => FERRY_ROUTES.includes(r.route_id) && {
    id: `F${r.route_id}`, name: FERRY_NAMES[r.route_id], short: "Ferry", color: "#0a7ea4", text: "#ffffff",
  },
  stopId: (s) => s.stop_id,
  stopName: (s) => ({ 4: "Brookfield Place", 10: "Hoboken Terminal", 12: "Liberty Harbor", 14: "Midtown / W 39th St", 18: "Pier 11 / Wall St" })[s.stop_id] ?? s.stop_name,
  headsign: (_, last) => last,
});
// The ferry company's own shapes are rough straight lines. 10-18, 10-4 and 17-4 are the middle of
// recorded boat tracks, 18-20 smooths the company's course, and the rest are from OpenStreetMap.
// Keys are stop ids. A leg nobody has drawn yet gets a straight line and a note to draw it.
const ferryLines = JSON.parse(readFileSync(join(ROOT, "scripts/ferry-segments.json"), "utf8"));
const drawnLegs = new Set();
const dock = (id) => round5([net.stops[`ferry-${id}`].lon, net.stops[`ferry-${id}`].lat]);
for (const p of net.patterns.filter((q) => net.routes[q.route].mode === "ferry")) {
  for (let i = 1; i < p.stops.length; i++) {
    const [a, b] = [p.stops[i - 1], p.stops[i]].map((id) => id.replace("ferry-", ""));
    const pair = ferryLines[`${a}-${b}`] ? `${a}-${b}` : `${b}-${a}`;
    if (drawnLegs.has(`${p.route}|${pair}`)) continue;
    drawnLegs.add(`${p.route}|${pair}`);
    if (!ferryLines[pair]) problems.push(`A ferry now runs between ${net.stops[`ferry-${a}`].name} and ${net.stops[`ferry-${b}`].name}, and its line on the map is straight. Draw it in scripts/ferry-segments.json as ${pair}.`);
    shapes.features.push({
      type: "Feature", properties: { route: p.route, mode: "ferry", pair }, geometry: { type: "LineString", coordinates: [dock(pair.split("-")[0]), ...(ferryLines[pair] ?? []), dock(pair.split("-")[1])] },
    });
  }
}
});

await agency("rail", "njtrail", async () => {
const rail = await addFeed({
  dir: join(dir, "njtrail"), mode: "rail", prefix: "rail",
  routes: (r) => RAIL_ROUTES.includes(r.route_short_name) && {
    id: "HBLR", name: "Hudson-Bergen Light Rail", short: "HBLR", color: "#008080", text: "#ffffff",
  },
  stopId: (s) => s.stop_id,
  stopName: (s) => railStopName(s.stop_name),
  headsign: (_, last) => last,
});
await addShapes(join(dir, "njtrail"), "rail", rail, 5);
});

await agency("bus", "njtbus", async () => {
const bus = await addFeed({
  dir: join(dir, "njtbus"), mode: "bus", prefix: "bus",
  routes: (r) => BUS_ROUTES.includes(r.route_short_name) && {
    id: r.route_short_name, name: BUS_NAMES[r.route_short_name], short: r.route_short_name,
    color: "#4c5661", text: "#ffffff",
  },
  // The terminal has separate ids for gates and drop-off. Riders know it as one place.
  stopId: (s) => (s.stop_name.startsWith("PORT AUTHORITY") ? "PABT" : s.stop_id),
  stopName: (s) => busStopName(s.stop_name),
  // "119J NEW YORK VIA JOURNAL SQUARE-Exact Fare" -> "New York Via Journal Square"
  headsign: (r) => busStopName(r.trip_headsign.replace(/-Exact Fare?$/i, "").replace(/^\d+[A-Z]?\s+/, "")
    .replace("SOCIETY HILL WESTSIDE AVE SOCIETY HILL SIP AVE", "SOCIETY HILL VIA SIP AVE")
    .replace("SECAUCUS UPS DR ONLY SECAUCUS", "SECAUCUS").replace("NEWARK-IVY", "NEWARK IVY")
    .replace("TURNPIKE EXP EXCHANGE PL", "EXCHANGE PLACE VIA TURNPIKE").replace(/\b(GATES|SIP) AVENUE\b/g, "$1 AVE").replace(/TERM$/, "TERMINAL")
    .replace("JERSEY CITY EXCHANGE", "EXCHANGE").replace(/\bEXCHANGE PL\b/, "EXCHANGE PLACE").replace(/\bJOURNAL SQ\b/, "JOURNAL SQUARE")
    .replace(/HAMILTON PK/, "HAMILTON PARK").replace(/CHRIST HOSP$/, "CHRIST HOSPITAL")
    .replace(/CONGRESS STA$/, "CONGRESS ST").replace("HOBOKEN-PATH", "HOBOKEN TERMINAL")
    .replace(/JERSEY CITY( AND)? BAYONNE/, "BAYONNE").replace("JERSEY CITY JFK", "JFK").replace("JERSEY CITY JOURNAL", "JOURNAL")).replaceAll(" Via ", " via "),
});
await addShapes(join(dir, "njtbus"), "bus", bus, 8);
});
if (!process.env.GTFS_DIR) rmSync(dir, { recursive: true, force: true });

for (const id of BUS_ROUTES) if (!net.patterns.some((p) => p.route === id)) problems.push(`The bus schedule has no trips for the ${id}.`);
for (const id of FERRY_ROUTES) if (!ENDED_ROUTES.includes(`F${id}`) && !net.patterns.some((p) => p.route === `F${id}`)) problems.push(`The ferry schedule has no trips for ${FERRY_NAMES[id]}.`);
problems.push(...runningOut(net, endDates(net, DATE_KEYS), compact(today), ENDED_ROUTES));
for (const problem of problems) console.warn(`Needs attention: ${problem}`);

const built = new Date().toISOString();
const write = (name, data) => writeFileSync(join(ROOT, `client/data/${name}.json`), JSON.stringify(data));
write("transit", { firstDate: compact(DATES[0]), feeds, ...net });
write("shapes", shapes);
write("docks", docks);
write("info", { format: DATA_FORMAT, built, through: Object.fromEntries(Object.entries(feeds).map(([mode, f]) => [mode, f.through])), problems });
