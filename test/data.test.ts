import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { DATA_FORMAT, type DataInfo, dataProblems } from "../config/data";
import docks from "../client/data/docks.json";
import info from "../client/data/info.json";
import shapes from "../client/data/shapes.json";
import streets from "../client/data/streets.json";
import transit from "../client/data/transit.json";
import { buildNet, type RawNet } from "../client/lib/net";
import { plan } from "../client/lib/planner";
import { boxAround, Streets, tilesIn, unpack } from "../client/lib/streets";
import { dayStart } from "../client/lib/time";
import { carryOver, endDates, runningOut } from "../scripts/freshness.mjs";

// These run on whatever is in client/data, so the daily refresh uses them before it publishes.
const raw = transit as unknown as RawNet;
const net = buildNet(raw);
const HOUR = 3_600_000;
const grove = { lat: 40.71966, lon: -74.04245 };
const tribeca = { lat: 40.7195, lon: -74.0089 };

test("a week of the schedule gets a rider to New York every day", () => {
  const start = dayStart(raw.firstDate);
  for (let day = 1; day <= 7; day++) {
    const { trips } = plan(net, null, grove, tribeca, start + (day * 24 + 9) * HOUR);
    expect(trips.length, `day ${day}`).toBeGreaterThan(0);
  }
});

test("every route has a line on the map, and every trip a known stop and service", () => {
  const drawn = new Set(shapes.features.map((f) => f.properties.route));
  // The holiday PATH route shares other lines' tracks.
  expect(Object.keys(raw.routes).filter((id) => !drawn.has(id) && id !== "ATW")).toEqual([]);
  expect(raw.patterns.filter((p) => !raw.routes[p.route] || p.stops.some((s) => !raw.stops[s]) || p.trips.some(([s]) => !raw.services[s]))).toEqual([]);
  expect(docks.length).toBeGreaterThan(50);
  expect(info.format).toBe(DATA_FORMAT);
});

test("every street tile is there and routes connect", () => {
  expect(streets.tiles.length).toBeGreaterThan(40);
  const file = (name: string) => `client/public/streets/${name}.bin`;
  expect(streets.tiles.filter((name) => !existsSync(file(name)))).toEqual([]);
  const exchange = { lat: 40.71676, lon: -74.03238 };
  const map = new Streets(new Map(tilesIn(boxAround([grove, exchange], 1000)).map((name) => [name, streets.tiles.includes(name) ? unpack(name, readFileSync(file(name))) : []])));
  for (const how of ["walk", "ride"] as const) {
    const { meters } = map.route(grove, exchange, how)!;
    expect(meters).toBeGreaterThan(850);
    expect(meters).toBeLessThan(2000);
  }
});

test("an agency that fails keeps its old trips on the right days", () => {
  const old = {
    firstDate: "20261229", stops: { a: { mode: "bus" }, b: { mode: "rail" } }, routes: { 1: { mode: "bus", name: "One" }, R: { mode: "rail", name: "R" } },
    services: ["1", "00101", "1"], patterns: [{ route: "1", stops: ["a"], trips: [[0, 60, 0], [1, 70, 0]] }, { route: "R", stops: ["b"], trips: [[2, 5, 0]] }],
  };
  const next = { stops: {}, routes: {}, services: ["111"], patterns: [] as { trips: unknown[] }[] };
  carryOver(old, next, "bus", "20261231");
  expect(next.services).toEqual(["111", "101"]);
  expect(next.patterns.map((p) => p.trips)).toEqual([[[1, 70, 0]]]);
  expect(Object.keys(next.stops)).toEqual(["a"]);
  const ends = endDates(next, ["20261231", "20270101", "20270102"]);
  expect(ends).toEqual({ 1: "20270102" });
  expect(runningOut(next, ends, "20261231")).toEqual(["The 1 bus has no trips after January 2, 2027 in the agency's schedule."]);
  expect(runningOut(next, ends, "20261231", ["1"])).toEqual([]);
  expect(runningOut(next, ends, "20261201")).toEqual([]);
});

test("says when published data is old or a schedule has ended", () => {
  const made: DataInfo = { format: 1, built: "2026-12-31T10:00:00Z", through: { path: "2027-01-02", ferry: "2027-12-31", rail: "2027-06-24", bus: "2027-06-24" }, problems: [] };
  expect(dataProblems(made, Date.parse("2027-01-02T10:00:00Z"))).toEqual([]);
  expect(dataProblems(made, Date.parse("2027-01-04T10:00:00Z"))).toEqual(["Schedules were last refreshed 4 days ago", "The path schedule ended 2027-01-02"]);
});
