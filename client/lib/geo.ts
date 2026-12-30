export type Point = { lat: number; lon: number };

export function meters(a: Point, b: Point): number {
  const lat = (b.lat - a.lat) * 111_320;
  const lon = (b.lon - a.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(lat, lon);
}

/** Streets aren't straight lines: add a quarter, then walk at about 3 mph. */
export const walkMinutes = (m: number) => Math.max(1, Math.round((m * 1.25) / 80));

/** Point a share of the way along a line of [lon, lat] pairs. */
export function along(line: [number, number][], share: number): [number, number] {
  const at = (p: [number, number]) => ({ lon: p[0], lat: p[1] });
  const lengths = line.slice(1).map((p, i) => meters(at(line[i]), at(p)));
  let left = lengths.reduce((a, b) => a + b, 0) * Math.max(0, Math.min(1, share));
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i] || i === lengths.length - 1) {
      const t = lengths[i] ? Math.min(1, left / lengths[i]) : 0;
      return [line[i][0] + (line[i + 1][0] - line[i][0]) * t, line[i][1] + (line[i + 1][1] - line[i][1]) * t];
    }
    left -= lengths[i];
  }
  return line[0];
}
