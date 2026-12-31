import type { LiveData } from "@config/live";
import { sideOf } from "@config/network";
import { describe, expect, test } from "vitest";
import { bikeToPath, type Dock } from "../client/lib/bikes";
import { arrivalAt, departures, indexLive } from "../client/lib/engine";
import transit from "../client/data/transit.json";
import { buildNet, connectionAfter, headsToNewYork, localConnection, type RawNet } from "../client/lib/net";
import { headingNear } from "../client/lib/geo";
import { plan } from "../client/lib/planner";
import { dayStart, fromInput, toInput } from "../client/lib/time";
import { boatHeading, estimateTrains } from "../client/lib/trains";

const MIN = 60_000;
const raw: RawNet = {
  firstDate: "20261229",
  feeds: { path: { through: "2027-01-01" }, ferry: { through: "2027-01-01" }, rail: { through: "2027-01-01" }, bus: { through: "2027-01-01" } },
  stops: {
    "path-GRV": { name: "Grove Street", lat: 40.71966, lon: -74.04245, mode: "path" },
    "path-EXP": { name: "Exchange Place", lat: 40.71676, lon: -74.03238, mode: "path" },
    "path-WTC": { name: "World Trade Center", lat: 40.71271, lon: -74.01193, mode: "path" },
    "ferry-17": { name: "Paulus Hook", lat: 40.71384, lon: -74.03239, mode: "ferry" },
    "ferry-14": { name: "Midtown", lat: 40.7606, lon: -74.00386, mode: "ferry" },
    "rail-1": { name: "Danforth Av", lat: 40.69236, lon: -74.08726, mode: "rail" },
    "rail-2": { name: "Exchange Place", lat: 40.71601, lon: -74.03409, mode: "rail" },
  },
  routes: {
    RED: { mode: "path", name: "Newark – World Trade Center", short: "PATH", color: "#f00", text: "#fff" },
    F19: { mode: "ferry", name: "Paulus Hook – Midtown", short: "Ferry", color: "#00f", text: "#fff" },
    HBLR: { mode: "rail", name: "Light Rail", short: "HBLR", color: "#088", text: "#fff" },
  },
  // Service 0 runs every day; service 1 only on Dec 29.
  services: ["1111", "1"],
  patterns: [
    { route: "RED", dir: "ny", sign: "World Trade Center", stops: ["path-GRV", "path-EXP", "path-WTC"], profiles: [[0, 3, 7]], trips: [[0, 1000, 0], [0, 1010, 0], [0, 1020, 0], [1, 1450, 0]] },
    { route: "F19", dir: "ny", sign: "Midtown", stops: ["ferry-17", "ferry-14"], profiles: [[0, 20]], trips: [[0, 990, 0, "a"], [0, 1030, 0, "b"]] },
    { route: "HBLR", dir: "local", sign: "Hoboken", stops: ["rail-1", "rail-2"], profiles: [[0, 12]], trips: [[0, 995, 0]] },
  ],
};
const net = buildNet(raw);
const day = dayStart("20261230");
const at = (m: number) => day + m * MIN;
const live = (part: Partial<LiveData>): LiveData => ({ at: at(1000), path: null, ferry: null, ...part });
const boat = { id: "7", name: "Jackie", lat: 40.72, lon: -74.03, bearing: null, trip: "a", at: at(1000) };

describe("time", () => {
  test("service days start at New York midnight", () => {
    expect(day).toBe(Date.UTC(2026, 11, 30, 5));
    expect(dayStart("20260704")).toBe(Date.UTC(2026, 6, 4, 4));
  });
  test("time picker values survive a round trip", () => {
    expect(toInput(fromInput("2026-12-30T17:05")!)).toBe("2026-12-30T17:05");
  });
});

describe("departures", () => {
  test("lists scheduled trips in the window", () => {
    expect(departures(net, null, "path-GRV", at(1001), at(1100)).map((d) => (d.at - day) / MIN)).toEqual([1010, 1020]);
  });
  test("finds a trip after midnight that belongs to the day before", () => {
    // 24:10 on Dec 29 is 12:10 AM on Dec 30.
    expect(departures(net, null, "path-GRV", at(0), at(60)).map((d) => (d.at - day) / MIN)).toEqual([10]);
  });
  test("lists nothing at the last stop", () => {
    expect(departures(net, null, "path-WTC", at(0), at(1440))).toEqual([]);
  });
  test("live PATH times replace the schedule until the last one", () => {
    const index = indexLive(net, live({ path: [{ station: "GRV", line: "RED", dir: "ny", target: "WTC", at: at(1012) }] }));
    const list = departures(net, index, "path-GRV", at(1000), at(1100));
    expect(list.map((d) => [(d.at - day) / MIN, d.live])).toEqual([[1012, true], [1020, false]]);
    expect(arrivalAt(list[0], 2)).toBe(at(1019));
  });
  test("follows a very late boat by trip id", () => {
    // Trip "a" is 29 minutes late, which is close to when trip "b" was due.
    const index = indexLive(net, live({ ferry: { boats: [boat], trips: [
      { trip: "a", boat: "7", stops: [["17", at(1019)], ["14", at(1039)]] }, { trip: "b", stops: [["17", at(1030)], ["14", at(1050)]] },
      { trip: "z", stops: [["99", at(1030)]] },
    ] } }));
    const list = departures(net, index, "ferry-17", at(1000), at(1100));
    expect(list.map((d) => [(d.at - day) / MIN, d.live, d.late])).toEqual([[1019, true, 29], [1030, false, 0]]);
  });
  test("falls back to stops and times when ferry trip ids change", () => {
    const index = indexLive(net, live({ ferry: { boats: [boat], trips: [{ trip: "new-id", boat: "7", stops: [["17", at(1032)], ["14", at(1052)]] }] } }));
    expect(departures(net, index, "ferry-17", at(1000), at(1100)).map((d) => [(d.at - day) / MIN, d.live])).toEqual([[1032, true]]);
  });
  test("marks a canceled ferry", () => {
    const index = indexLive(net, live({ ferry: { boats: [], trips: [{ trip: "b", canceled: true, stops: [["17", at(1030)], ["14", at(1050)]] }] } }));
    expect(departures(net, index, "ferry-17", at(1000), at(1100))[0].canceled).toBe(true);
  });
});

describe("planner", () => {
  const grove = { lat: 40.7197, lon: -74.0425 };
  const wtc = { lat: 40.7127, lon: -74.0119 };
  test("rides direct when it can", () => {
    const { trips } = plan(net, null, grove, wtc, at(1005));
    expect(trips[0].legs.map((l) => l.departure.route.id)).toEqual(["RED"]);
    expect(trips[0].legs[0].departure.at).toBe(at(1010));
  });
  test("changes from light rail to PATH", () => {
    const { trips } = plan(net, null, { lat: 40.6924, lon: -74.0873 }, wtc, at(985));
    expect(trips[0].legs.map((l) => l.departure.route.id)).toEqual(["HBLR", "RED"]);
    expect(trips[0].legs[1].departure.at).toBeGreaterThan(trips[0].legs[0].arrive);
  });
  test("never walks across the Hudson", () => {
    const { trips, walkOnly } = plan(net, null, { lat: 40.7138, lon: -74.0324 }, wtc, at(1200));
    expect(trips).toEqual([]);
    expect(walkOnly).toBeNull();
  });
});

describe("local buses", () => {
  const stop = (lat: number, lon: number) => ({ name: "Stop", lat, lon, mode: "bus" as const });
  const bus = (sign: string, stops: string[], extra = {}) => ({ route: "80", dir: "local" as const, sign, stops, profiles: [[0, 4, 8]], trips: [[0, 985, 0]] as [number, number, number][], ...extra });
  const local = buildNet({
    ...raw,
    stops: { ...raw.stops, "bus-west": stop(40.7197, -74.0725), "bus-mid": stop(40.7197, -74.0575), "bus-grove": stop(40.7199, -74.0431) },
    routes: { ...raw.routes, 80: { mode: "bus", name: "Local", short: "80", color: "#444", text: "#fff" } },
    patterns: [...raw.patterns, bus("Grove", ["bus-west", "bus-mid", "bus-grove"]), bus("West", ["bus-grove", "bus-mid", "bus-west"]), bus("No exit", ["bus-west", "bus-mid", "bus-grove"], { noExit: [2] })],
  });
  const [toward, away, noExit] = local.patterns.slice(-3);
  test("know which PATH station they reach", () => {
    expect(connectionAfter(local, toward, 0)?.id).toBe("path-GRV");
    expect(connectionAfter(local, away, 1)).toBeUndefined();
    expect(connectionAfter(local, noExit, 0)).toBeUndefined();
  });
  test("don't offer a ride to a station the rider is already at", () => {
    expect(connectionAfter(local, toward, 2)).toBeUndefined();
  });
  test("name PATH over a ferry they reach first", () => {
    // Light rail passes Paulus Hook just before Exchange Place.
    const passes = buildNet({ ...raw, stops: { ...raw.stops, "rail-0": { name: "Essex St", lat: 40.7128, lon: -74.0355, mode: "rail" } },
      patterns: [{ route: "HBLR", dir: "local", sign: "North", stops: ["rail-1", "rail-0", "rail-2"], profiles: [[0, 5, 8]], trips: [[0, 985, 0]] }] });
    expect(connectionAfter(passes, passes.patterns[0], 0)?.id).toBe("path-EXP");
  });
  test("don't send a rider away from New York to reach PATH", () => {
    const newark = { ...local.stops.get("path-GRV")!, id: "path-NWK", lat: 40.73454, lon: -74.16375 };
    const rider = { lat: 40.716, lon: -74.048 };
    expect(headsToNewYork(local, rider, newark)).toBe(false);
    expect(headsToNewYork(local, rider, local.stops.get("path-EXP")!)).toBe(true);
  });
  test("drop a local ride that keeps going past PATH into New Jersey", () => {
    const rider = { lat: 40.71651, lon: -74.04888 };
    const net = buildNet(transit as RawNet);
    const p = net.patterns.find((x) => x.route === "HBLR" && x.sign === "West Side Av");
    const idx = p!.stops.findIndex((id) => net.stops.get(id)!.name === "Harsimus Cove");
    expect(localConnection(net, rider, "ny", p!, idx)).toBeUndefined();
    const towardPath = net.patterns.find((x) => x.route === "HBLR" && x.sign === "Hoboken Terminal");
    const board = towardPath!.stops.findIndex((id) => net.stops.get(id)!.name === "Jersey Av");
    expect(localConnection(net, rider, "ny", towardPath!, board)?.name).toBe("Exchange Place");
  });
  test("connect to PATH in the planner", () => {
    const { trips } = plan(local, null, { lat: 40.7197, lon: -74.0725 }, { lat: 40.7127, lon: -74.0119 }, at(980));
    expect(trips[0].legs.map((l) => l.departure.route.id)).toEqual(["80", "RED"]);
  });
});

describe("biking in trip plans", () => {
  const home = { lat: 40.7125, lon: -74.055 };
  const wtc = { lat: 40.7127, lon: -74.0119 };
  const dock = (id: string, lat: number, lon: number, bikes: number, spaces: number): Dock => ({ id, name: id, lat, lon, bikes, electric: 0, spaces });
  const docks = [dock("home", 40.7127, -74.0545, 5, 5), dock("grove", 40.7194, -74.0431, 5, 5)];
  test("a bike ride catches a train that walking would miss", () => {
    // 1010 leaves in 14 minutes: too soon on foot.
    const now = at(996);
    expect(plan(net, null, home, wtc, now).trips[0].legs[0].departure.at).toBe(at(1020));
    const [first] = plan(net, null, home, wtc, now, docks).trips;
    expect([first.bikeTo?.from.id, first.bikeTo?.to.id, first.legs[0].departure.at]).toEqual(["home", "grove", at(1010)]);
    expect(first.leave).toBe(at(1010) - (first.bikeTo!.total + 1) * MIN);
  });
  test("bikes to the station that lets the rider leave later for the same train", () => {
    // Exchange Place has the dock with no walk, but the ride there is longer.
    const all = [dock("home", 40.7127, -74.0545, 5, 5), dock("grove", 40.7194, -74.0431, 5, 5), dock("exchange", 40.71676, -74.03238, 5, 5)];
    for (const list of [all, [...all].reverse()]) {
      const bike = plan(net, null, home, wtc, at(985), list).trips.find((t) => t.bikeTo)!;
      expect([bike.legs[0].from.id, bike.legs[0].departure.at]).toEqual(["path-GRV", at(1000)]);
      expect(plan(net, null, home, wtc, at(985), list).trips.filter((t) => t.bikeTo)).toHaveLength(1);
    }
  });
  test("rides home from the station", () => {
    const back = buildNet({ ...raw, patterns: [{ route: "RED", dir: "nj", sign: "Newark", stops: ["path-WTC", "path-GRV"], profiles: [[0, 7]], trips: [[0, 1000, 0]] }] });
    const trips = plan(back, null, wtc, home, at(990), docks).trips;
    expect([trips[0].bikeFrom?.from.id, trips[0].bikeFrom?.to.id]).toEqual(["grove", "home"]);
    expect(trips[0].arrive).toBe(at(1007 + trips[0].bikeFrom!.total));
    expect(trips.filter((t) => t.bikeFrom ?? t.bikeTo)).toHaveLength(1);
  });
  test("leaves bikes out when they don't help", () => {
    // The only bike trip here is a later train that takes longer than one on foot.
    const slow = buildNet({ ...raw, patterns: [
      { route: "RED", dir: "ny", sign: "World Trade Center", stops: ["path-EXP", "path-WTC"], profiles: [[0, 4]], trips: [[0, 1015, 0]] },
      { route: "F19", dir: "ny", sign: "World Trade Center", stops: ["path-GRV", "path-WTC"], profiles: [[0, 30]], trips: [[0, 1020, 0]] },
    ] });
    const riverside = { lat: 40.7125, lon: -74.037 };
    const far = [dock("a", 40.7127, -74.0372, 5, 5), dock("grove", 40.7194, -74.0431, 5, 5)];
    const { trips } = plan(slow, null, riverside, wtc, at(985), far);
    expect(trips.some((t) => !t.bikeTo)).toBe(true);
    expect(trips.some((t) => t.bikeTo)).toBe(false);
    expect(plan(net, null, { lat: 40.7197, lon: -74.0425 }, wtc, at(996), docks).trips.some((t) => t.bikeTo)).toBe(false);
  });
});

describe("biking to PATH", () => {
  const home = { lat: 40.7125, lon: -74.055 };
  const dock = (id: string, lat: number, lon: number, bikes: number, spaces: number): Dock => ({ id, name: id, lat, lon, bikes, electric: 0, spaces });
  const near = dock("near", 40.7127, -74.0545, 5, 0);
  const grove = dock("grove", 40.7194, -74.0431, 0, 8);
  test("picks a dock with bikes and one with space by the station", () => {
    const trip = bikeToPath(net, [near, dock("empty", 40.7125, -74.055, 0, 9), grove, dock("full", 40.7196, -74.0425, 9, 0)], home)!;
    expect([trip.station.id, trip.from.id, trip.to.id]).toEqual(["path-GRV", "near", "grove"]);
    expect(trip.total).toBeLessThan(trip.walkOnly);
  });
  test("prefers a dock that won't run out on the way", () => {
    expect(bikeToPath(net, [dock("last", 40.7125, -74.055, 1, 0), near, grove], home)!.from.id).toBe("near");
    expect(bikeToPath(net, [dock("last", 40.7125, -74.055, 1, 0), grove], home)!.from.id).toBe("last");
  });
  test("says nothing when there's no space, or the station is close", () => {
    expect(bikeToPath(net, [near], home)).toBeNull();
    expect(bikeToPath(net, [near, grove], { lat: 40.7197, lon: -74.0425 })).toBeNull();
  });
});

test("knows which side of the river a place is on", () => {
  for (const [lat, lon] of [[40.7138, -74.0324], [40.7351, -74.0265], [40.7526, -74.0219], [40.6873, -74.0752], [40.7759, -74.0129]]) expect(sideOf(lat, lon)).toBe("nj");
  for (const [lat, lon] of [[40.715, -74.0178], [40.7032, -74.0061], [40.7606, -74.0039], [40.733, -74.0071]]) expect(sideOf(lat, lon)).toBe("ny");
});

test("places a train between two stations from their countdowns", () => {
  const tracks = new Map([["path-EXP>path-WTC", [[-74.03238, 40.71676], [-74.01193, 40.71271]] as [number, number][]]]);
  const sign = (station: string, m: number) => ({ station, line: "RED", dir: "ny" as const, target: "WTC", at: at(m) });
  // Exchange Place now lists only the next train, so this one is halfway under the river.
  const [train, ...rest] = estimateTrains(net, [sign("EXP", 1010), sign("WTC", 1002)], tracks, at(1000));
  expect(rest).toEqual([]);
  expect(train.lon).toBeCloseTo((-74.03238 - 74.01193) / 2, 4);
  // A train Exchange Place still expects hasn't left it yet.
  expect(estimateTrains(net, [sign("EXP", 1001.5), sign("WTC", 1005)], tracks, at(1001.2))).toEqual([]);
});

describe("direction arrows", () => {
  test("follow the line, not a straight shot to the end", () => {
    const line: [number, number][] = [[-74.03, 40.7], [-74.03, 40.72], [-74.01, 40.72]];
    expect(headingNear(line, { lon: -74.0301, lat: 40.71 })).toBeCloseTo(0);
    expect(headingNear(line, { lon: -74.02, lat: 40.7201 })).toBeCloseTo(90);
    expect(headingNear([...line].reverse(), { lon: -74.02, lat: 40.7201 })).toBeCloseTo(270);
  });
  test("a boat uses its own heading at sea and the route's heading at the dock", () => {
    const tracks = new Map([["ferry-17>ferry-14", [[-74.03239, 40.71384], [-74.02, 40.71384], [-74.00386, 40.7606]] as [number, number][]]]);
    const index = indexLive(net, live({ ferry: { boats: [boat], trips: [{ trip: "a", boat: "7", stops: [["17", at(990)], ["14", at(1010)]] }] } }));
    const sea = { ...boat, lat: 40.73, lon: -74.015 };
    expect(boatHeading(net, index, { ...sea, bearing: 33 }, tracks, at(1000))).toBe(33);
    expect(boatHeading(net, index, { ...sea, bearing: null }, tracks, at(1000))).toBeCloseTo(14.7, 0);
    expect(boatHeading(net, index, { ...boat, lat: 40.7139, lon: -74.0322, bearing: 250 }, tracks, at(1000))).toBeCloseTo(90);
  });
});
