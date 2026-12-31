import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { readFeed } from "../src/gtfs-rt.ts";
import { parseBikes, parseFerry, parseFerryAlerts, parseNjtAlerts, parseNjtDate, parsePath, parsePathAlerts, parsePlaces, spellOutPath } from "../src/parse.ts";

const file = (name: string) => readFileSync(`test/fixtures/${name}`);
const now = Number(file("recorded-at.txt")) * 1000;
const feed = (name: string) => readFeed(new Uint8Array(file(name)));

test("reads recorded PATH signs", () => {
  const trains = parsePath(JSON.parse(file("ridepath.json").toString()), now);
  expect(new Set(trains.map((t) => t.station)).size).toBe(13);
  expect(trains.every((t) => ["RED", "GRE", "BLU", "YEL", "ATW"].includes(t.line))).toBe(true);
  expect(trains.every((t) => Math.abs(t.at - now) < 60 * 60_000)).toBe(true);
});

test("drops PATH signs that stopped updating", () => {
  expect(() => parsePath(JSON.parse(file("ridepath.json").toString()), now + 10 * 60_000)).toThrow("stopped updating");
});

test("rejects an unexpected PATH reply instead of showing no trains", () => {
  expect(() => parsePath({}, now)).toThrow();
});

test("tells the two Journal Square to 33rd Street services apart", () => {
  const sign = (lineColor: string, headSign: string) => parsePath({
    results: [{ consideredStation: "GRV", destinations: [{ label: "ToNY", messages: [{ target: "33S", secondsToArrival: "60", lineColor, headSign, lastUpdated: new Date(now).toISOString() }] }] }],
  }, now)[0].line;
  expect(sign("FF9900", "33rd Street")).toBe("YEL");
  expect(sign("4D92FB,FF9900", "33rd Street via Hoboken")).toBe("ATW");
});

test("reads recorded ferry trips and boats", () => {
  const ferry = parseFerry(feed("ferry-trips.pb"), feed("ferry-boats.pb"), now);
  expect(ferry.trips.length).toBeGreaterThan(50);
  expect(ferry.trips.find((t) => t.trip === "5044")!.stops.map(([id]) => id)).toEqual(["17", "14"]);
  expect(ferry.boats.length).toBeGreaterThan(5);
  for (const b of ferry.boats) {
    expect(b.name).not.toBe("");
    expect(b.lat).toBeGreaterThan(40.4);
    expect(b.lon).toBeLessThan(-73.8);
  }
});

test("a cut-off ferry feed fails instead of reading as empty", () => {
  expect(() => readFeed(new Uint8Array(file("ferry-trips.pb")).subarray(0, 900))).toThrow();
});

test("spells out PATH alerts", () => {
  expect(spellOutPath("03:59 PM: HOB-33, JSQ-33 delayed between HOB, NWPT, CHRS St."))
    .toBe("Hoboken–33rd St, Journal Square–33rd St delayed between Hoboken, Newport, Christopher St.");
  const [alert] = parsePathAlerts({ data: [{ ModifiedDate: "1798664351620", incidentMessage: { preMessage: "HOB-33 delayed." } }] });
  expect(alert).toMatchObject({ routes: ["BLU"], at: 1798664351620 });
});

test("ferry alerts keep only this app's routes", () => {
  const alert = (routes: string[]) => ({ id: "1", header: "Dock closed", description: "", routes, url: "" });
  expect(parseFerryAlerts({ at: 0, trips: [], vehicles: [], alerts: [alert(["50"]), alert(["23"]), alert([])] }).map((a) => a.routes)).toEqual([["F23"], []]);
});

test("NJ Transit alerts keep only this app's routes", () => {
  const item = (title: string, text: string) => `<item><title>${title}</title><description>${text}</description><link>https://www.njtransit.com/node/1</link><pubDate>Jul 4, 2026 02:00:00 PM</pubDate></item>`;
  const bus = parseNjtAlerts(`<rss>${item("BUS 452 - x", "Camden detour")}${item("BUS 119 - x", "Detour &amp; delays")}</rss>`, "bus");
  expect(bus).toHaveLength(1);
  expect(bus[0]).toMatchObject({ routes: ["119"], text: "Detour & delays" });
  expect(parseNjtAlerts(`<rss>${item("x", "River LINE: changes")}${item("x", "8th Street elevator")}</rss>`, "rail")).toHaveLength(1);
});

test("one bus alert posted for several routes shows once, and dates aren't route numbers", () => {
  const item = (route: string, text: string, date = "Dec 1, 2026 02:00:00 PM") => `<item><title>BUS ${route} - x</title><description>${text}</description><pubDate>${date}</pubDate></item>`;
  const alerts = parseNjtAlerts(`<rss>${item("80", "Holiday service")}${item("119", "Holiday service", "Dec 30, 2026 02:00:00 PM")}${item("400", "Detour on January 1 at 10 AM")}</rss>`, "bus");
  expect(alerts.map((a) => [a.routes, a.at])).toEqual([[["80", "119"], Date.UTC(2026, 11, 30, 19)]]);
});

test("NJ Transit dates are New York time, summer and winter", () => {
  expect(parseNjtDate("Jul 4, 2026 02:00:00 PM")).toBe(Date.UTC(2026, 6, 4, 18));
  expect(parseNjtDate("Dec 30, 2026 02:00:00 PM")).toBe(Date.UTC(2026, 11, 30, 19));
});

test("bike counts skip docks that are elsewhere, quiet or not lending", () => {
  const dock = (station_id: string, extra = {}) => ({
    station_id, num_bikes_available: 6, num_ebikes_available: 2, num_docks_available: 4, is_installed: 1, is_renting: 1, is_returning: 1, last_reported: 10_000, ...extra,
  });
  const stations = [dock("a"), dock("quiet", { last_reported: 1000 }), dock("no-rent", { is_renting: 0 }), dock("full", { is_returning: 0 }), dock("brooklyn")];
  expect(parseBikes({ last_updated: 10_060, data: { stations } }, new Set(["a", "quiet", "no-rent", "full"])))
    .toEqual({ at: 10_060_000, docks: { a: [6, 2, 4], "no-rent": [0, 0, 4], full: [6, 2, 0] } });
  expect(() => parseBikes({}, new Set())).toThrow();
});

test("search drops places outside the area", () => {
  const at = (lon: number, lat: number) => ({ geometry: { coordinates: [lon, lat] as [number, number] }, properties: { name: "Main St", city: "X" } });
  expect(parsePlaces({ features: [at(-74.04, 40.72), at(-80, 35)] })).toHaveLength(1);
});
