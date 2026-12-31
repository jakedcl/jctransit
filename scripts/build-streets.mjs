/**
 * Downloads the streets around every stop from OpenStreetMap and writes the tiles in
 * client/public/streets and the list of them in client/data/streets.json.
 * Run: npm run streets:build. Streets change slowly, so once in a while is enough.
 * OSM_DIR=<dir> keeps the downloads in <dir> and reuses them.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { AREA } from "../config/network.ts";
import { TILE } from "../config/streets.ts";
import { meters } from "./geometry.mjs";
import { dropIslands, joinChains, pack, toEdges } from "./streets.mjs";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "client/public/streets");
const COLUMNS = 4;
const ROWS = 3;
/** Streets farther than this from every stop are left out. */
const REACH = 2500;
/** Smaller bits of street cut off from the rest are left out. */
const SMALLEST_ISLAND = 300;
const SKIP = "motorway|motorway_link|proposed|construction|raceway|bus_guideway|corridor|elevator|platform";
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function download(box) {
  const file = process.env.OSM_DIR && join(process.env.OSM_DIR, `${box.join("_")}.json`);
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const query = `[out:json][timeout:120];way[highway][highway!~"^(${SKIP})$"](${box.join()});out body;>;out skel qt;`;
  for (let tries = 1; ; tries++) {
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST", headers: { "User-Agent": "transit-street-builder" }, body: new URLSearchParams({ data: query }),
    }).catch((error) => ({ ok: false, status: String(error) }));
    if (res.ok) {
      const data = await res.json();
      // A timeout on their side still answers 200, with a remark and only some of the streets.
      if (!data.remark) {
        if (file) writeFileSync(file, JSON.stringify(data));
        return data;
      }
    }
    if (tries === 5) throw new Error(`OpenStreetMap download failed for ${box}: ${res.status}`);
    await wait(tries * 10_000);
  }
}

const boxes = [];
const [width, height] = [(AREA.east - AREA.west) / COLUMNS, (AREA.north - AREA.south) / ROWS];
for (let x = 0; x < COLUMNS; x++) {
  for (let y = 0; y < ROWS; y++) {
    boxes.push([AREA.south + y * height, AREA.west + x * width, AREA.south + (y + 1) * height, AREA.west + (x + 1) * width].map((n) => +n.toFixed(4)));
  }
}
const nodes = new Map();
const ways = new Map();
const queue = [...boxes];
// Two at a time is what the free server allows.
await Promise.all([0, 1].map(async () => {
  for (let box = queue.shift(); box; box = queue.shift()) {
    for (const e of (await download(box)).elements) {
      if (e.type === "node") nodes.set(e.id, [e.lon, e.lat]);
      else ways.set(e.id, e);
    }
    console.log(`Got ${box}`);
  }
}));

const stops = Object.values(JSON.parse(readFileSync(join(ROOT, "client/data/transit.json"), "utf8")).stops).map((s) => [s.lon, s.lat]);
if (!stops.length || stops.some((s) => !s.every(Number.isFinite))) throw new Error("Couldn't read the stops");
const near = (name) => {
  const middle = name.split("_").map((n) => (Number(n) + 0.5) * TILE);
  return stops.some((s) => meters(s, middle) < REACH);
};
// Sorted, so the same streets always give the same files.
const sorted = [...ways.values()].sort((a, b) => a.id - b.id);
const edges = joinChains(dropIslands(toEdges(nodes, sorted), SMALLEST_ISLAND));
const tiles = [...pack(edges, 1.5)].filter(([name]) => near(name)).sort(([a], [b]) => (a < b ? -1 : 1));

const hash = createHash("sha256");
for (const [name, bytes] of tiles) hash.update(name).update(bytes);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const [name, bytes] of tiles) writeFileSync(join(OUT, `${name}.bin`), bytes);
writeFileSync(join(ROOT, "client/data/streets.json"), JSON.stringify({ built: new Date().toISOString(), version: hash.digest("hex").slice(0, 8), tiles: tiles.map(([name]) => name) }));
const size = tiles.reduce((sum, [, b]) => sum + b.length, 0);
console.log(`${tiles.length} street tiles, ${(size / 1024).toFixed(0)} KB, largest ${(Math.max(...tiles.map(([, b]) => b.length)) / 1024).toFixed(0)} KB`);
