/** Keeps one agency's trouble from spoiling the rest, and spots schedules about to run out. */

/** Warn this many days before a route's trips end. */
const NOTICE = 14;
const day = (key) => Date.UTC(+key.slice(0, 4), +key.slice(4, 6) - 1, +key.slice(6)) / 86_400_000;

/** Copies an agency's stops, routes and trips from an older build, moved to the new first day. */
export function carryOver(old, net, mode, firstDate) {
  const shift = day(firstDate) - day(old.firstDate);
  const services = new Map();
  const serviceOf = (i) => {
    if (!services.has(i)) {
      const days = shift >= 0 ? old.services[i].slice(shift) : "0".repeat(-shift) + old.services[i];
      services.set(i, days.includes("1") ? net.services.push(days) - 1 : -1);
    }
    return services.get(i);
  };
  for (const part of ["stops", "routes"]) for (const [id, x] of Object.entries(old[part])) if (x.mode === mode) net[part][id] = x;
  for (const p of old.patterns) {
    if (old.routes[p.route].mode !== mode) continue;
    const trips = p.trips.map(([s, ...rest]) => [serviceOf(s), ...rest]).filter(([s]) => s >= 0);
    if (trips.length) net.patterns.push({ ...p, trips });
  }
}

/** The last day each route has a trip. */
export function endDates(net, dates) {
  const last = {};
  for (const p of net.patterns) for (const [s] of p.trips) last[p.route] = Math.max(last[p.route] ?? 0, net.services[s].lastIndexOf("1"));
  return Object.fromEntries(Object.entries(last).map(([route, i]) => [route, dates[i]]));
}

export function runningOut(net, ends, today, expected = []) {
  return Object.entries(ends).filter(([id, end]) => !expected.includes(id) && day(end) - day(today) < NOTICE).map(([id, end]) => {
    const { mode, name } = net.routes[id];
    const when = new Date(day(end) * 86_400_000).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
    return `${mode === "bus" ? `The ${id} bus` : name} has no trips after ${when} in the agency's schedule.`;
  });
}
