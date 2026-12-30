const M_LAT = 111_320;
const M_LON = 84_300; // at 40.7 degrees north

export function meters(a, b) {
  return Math.hypot((a[0] - b[0]) * M_LON, (a[1] - b[1]) * M_LAT);
}

function distToSegment(p, a, b) {
  const px = (p[0] - a[0]) * M_LON;
  const py = (p[1] - a[1]) * M_LAT;
  const bx = (b[0] - a[0]) * M_LON;
  const by = (b[1] - a[1]) * M_LAT;
  const len = bx * bx + by * by;
  const t = len ? Math.max(0, Math.min(1, (px * bx + py * by) / len)) : 0;
  return Math.hypot(px - t * bx, py - t * by);
}

/** Douglas-Peucker, tolerance in meters. */
export function simplify(points, tolerance) {
  if (points.length < 3) return points;
  let worst = 0;
  let at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = distToSegment(points[i], points[0], points[points.length - 1]);
    if (d > worst) {
      worst = d;
      at = i;
    }
  }
  if (worst <= tolerance) return [points[0], points[points.length - 1]];
  return [
    ...simplify(points.slice(0, at + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(at), tolerance),
  ];
}

export const round5 = (p) => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5];

/** The part of a line between the points closest to two stations. */
export function sliceBetween(line, from, to) {
  const nearest = (p) =>
    line.reduce((best, q, i) => (meters(p, q) < meters(p, line[best]) ? i : best), 0);
  const a = nearest(from);
  const b = nearest(to);
  const part = a <= b ? line.slice(a, b + 1) : line.slice(b, a + 1).reverse();
  return [from, ...part.slice(1, -1), to];
}
