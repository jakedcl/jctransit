import { describe, expect, test } from "vitest";
import { meters } from "../client/lib/geo";
import { boxAround, ROUGH, Streets, tilesIn, unpack } from "../client/lib/streets";
import { classify, dropIslands, joinChains, pack, toEdges } from "../scripts/streets.mjs";

// A small town of blocks 0.001 degrees apart. Corner "x,y" is at column x, row y.
const at = (x: number, y: number) => ({ lat: 40.705 + y * 0.001, lon: -74.055 + x * 0.001 });
const corner = (x: number, y: number) => y * 100 + x + 1;
type Way = { nodes: number[]; tags: Record<string, string> };
const nodes = new Map<number, [number, number]>();
for (let x = 0; x < 12; x++) for (let y = 0; y < 12; y++) nodes.set(corner(x, y), [at(x, y).lon, at(x, y).lat]);

function town(ways: Way[]) {
  const files = pack(joinChains(dropIslands(toEdges(nodes, ways), 3)), 1.5);
  const names = tilesIn(boxAround([at(-10, -10), at(20, 20)]));
  return new Streets(new Map(names.map((name) => [name, files.has(name) ? unpack(name, files.get(name)!) : []])));
}
const row = (y: number, x0: number, x1: number, tags: Record<string, string> = { highway: "residential" }) =>
  ({ nodes: Array.from({ length: Math.abs(x1 - x0) + 1 }, (_, i) => corner(x0 + Math.sign(x1 - x0) * i, y)), tags });
const column = (x: number, y0: number, y1: number, tags: Record<string, string> = { highway: "residential" }) =>
  ({ nodes: Array.from({ length: Math.abs(y1 - y0) + 1 }, (_, i) => corner(x, y0 + Math.sign(y1 - y0) * i)), tags });
const near = (value: number, want: number) => expect(Math.abs(value - want)).toBeLessThan(4);
const [ACROSS, UP] = [meters(at(0, 0), at(1, 0)), meters(at(0, 0), at(0, 1))];

describe("street map", () => {
  // A ring road: along the bottom, up the right side, back along the top and down the left.
  const ring = [row(0, 0, 4), column(4, 0, 4), row(4, 4, 0), column(0, 4, 0)];

  test("routes around the block, not through it", () => {
    const route = town(ring).route(at(1, 0), at(3, 4), "walk")!;
    near(route.meters, 4 * ACROSS + 4 * UP);
    expect(route.line[0]).toEqual([at(1, 0).lon, at(1, 0).lat]);
    expect(route.line.at(-1)).toEqual([at(3, 4).lon, at(3, 4).lat]);
  });

  test("the drawn line is as long as the distance, both ways and mid-block", () => {
    const streets = town(ring);
    const size = (line: [number, number][]) => line.slice(1).reduce((sum, p, i) => sum + meters({ lon: line[i][0], lat: line[i][1] }, { lon: p[0], lat: p[1] }), 0);
    const [a, b] = [at(1.4, 0.05), at(4.05, 2.3)];
    const [there, back] = [streets.route(a, b, "walk")!, streets.route(b, a, "walk")!];
    near(size(there.line), there.meters);
    near(there.meters, back.meters);
    expect(back.line[0]).toEqual([b.lon, b.lat]);
    near(streets.route(at(1.2, 0), at(1.7, 0), "walk")!.meters, ACROSS / 2);
  });

  test("bikes follow one-way streets, people on foot don't", () => {
    const oneway = { highway: "residential", oneway: "yes" };
    const streets = town([row(0, 0, 4, oneway), column(4, 0, 4, oneway), row(4, 4, 0, oneway), column(0, 4, 0, oneway)]);
    near(streets.route(at(1, 0), at(3, 0), "ride")!.meters, 2 * ACROSS);
    near(streets.route(at(3, 0), at(1, 0), "walk")!.meters, 2 * ACROSS);
    near(streets.route(at(3, 0), at(1, 0), "ride")!.meters, 6 * ACROSS + 8 * UP);
    // Same answers when asked again, in the other order.
    near(streets.route(at(1, 0), at(3, 0), "ride")!.meters, 2 * ACROSS);
  });

  test("says nothing and falls back when streets are missing or don't connect", () => {
    const streets = town([...ring, row(8, 7, 11), column(11, 8, 11), row(11, 11, 7), column(7, 11, 8)]);
    expect(streets.route(at(1, 0), at(8, 8), "walk")).toBeNull();
    expect(streets.walk(at(1, 0), at(8, 8))).toBe(ROUGH.walk(at(1, 0), at(8, 8)));
    const empty = new Streets(new Map());
    expect(empty.route(at(0, 0), at(1, 0), "walk")).toBeNull();
    expect(empty.ride(at(0, 0), at(4, 0))).toBe(ROUGH.ride(at(0, 0), at(4, 0)));
  });

  test("reads who may use a street", () => {
    expect(classify({ highway: "motorway" })).toEqual({ walk: 0, forward: 0, back: 0 });
    expect(classify({ highway: "steps" })).toEqual({ walk: 1, forward: 0, back: 0 });
    expect(classify({ highway: "footway" }).forward).toBe(0);
    expect(classify({ highway: "footway", bicycle: "designated" }).forward).toBe(1);
    expect(classify({ highway: "residential", access: "private" }).walk).toBe(0);
    expect(classify({ highway: "trunk" }).walk).toBe(0);
    const lane = classify({ highway: "secondary", oneway: "yes", "cycleway:right": "lane" });
    expect([lane.forward, lane.back]).toEqual([2, 0]);
    expect(classify({ highway: "residential", oneway: "yes", "oneway:bicycle": "no" }).back).toBeGreaterThan(0);
  });
});
