export type Point = { lat: number; lon: number };

export function meters(a: Point, b: Point): number {
  const lat = (b.lat - a.lat) * 111_320;
  const lon = (b.lon - a.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(lat, lon);
}

/** About 3 mph, for meters along the street. */
export const walkMinutes = (m: number) => Math.max(1, Math.round(m / 80));
/** About 9 mph with stops, plus a minute to unlock. */
export const rideMinutes = (m: number) => 1 + Math.max(1, Math.round(m / 240));

type Line = [number, number][];
const pt = (p: [number, number]): Point => ({ lon: p[0], lat: p[1] });
const lengths = (line: Line) => line.slice(1).map((p, i) => meters(pt(line[i]), pt(p)));
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

/** Point some meters along a line, clamped to its ends. */
function pointAt(line: Line, sizes: number[], distance: number): Point {
  let left = Math.max(0, distance);
  for (let i = 0; i < sizes.length; i++) {
    if (left <= sizes[i] && sizes[i]) {
      const t = left / sizes[i];
      return { lon: line[i][0] + (line[i + 1][0] - line[i][0]) * t, lat: line[i][1] + (line[i + 1][1] - line[i][1]) * t };
    }
    left -= sizes[i];
  }
  return pt(line[line.length - 1]);
}

/** Compass direction of travel, over enough of the line that a short jog into a station doesn't show. */
const REACH = 150;
function headingAt(line: Line, sizes: number[], distance: number): number {
  const a = pointAt(line, sizes, distance - REACH);
  const b = pointAt(line, sizes, distance + REACH);
  const east = (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180);
  return ((Math.atan2(east, b.lat - a.lat) * 180) / Math.PI + 360) % 360;
}

/** Direction of travel where a line passes closest to a point. */
export function headingNear(line: Line, p: Point): number {
  const sizes = lengths(line);
  const squash = Math.cos((p.lat * Math.PI) / 180);
  let best = { gap: Infinity, distance: 0 };
  let passed = 0;
  for (let i = 0; i < sizes.length; i++) {
    const [a, b] = [line[i], line[i + 1]];
    const [bx, by] = [(b[0] - a[0]) * squash, b[1] - a[1]];
    const [px, py] = [(p.lon - a[0]) * squash, p.lat - a[1]];
    const t = clamp((px * bx + py * by) / (bx * bx + by * by || 1), 0, 1);
    const gap = Math.hypot(px - t * bx, py - t * by);
    if (gap < best.gap) best = { gap, distance: passed + t * sizes[i] };
    passed += sizes[i];
  }
  return headingAt(line, sizes, best.distance);
}

/** Point a share of the way along a line of [lon, lat] pairs, and the direction of travel there. */
export function along(line: Line, share: number): Point & { heading: number } {
  const sizes = lengths(line);
  const distance = sizes.reduce((a, b) => a + b, 0) * clamp(share, 0, 1);
  return { ...pointAt(line, sizes, distance), heading: headingAt(line, sizes, distance) };
}
