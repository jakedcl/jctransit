import { MODE_LABEL, type Side } from "@config/network";
import { useMemo, useState } from "preact/hooks";
import { Link } from "wouter";
import { AlertsHere, Badge, DirectionTabs, EndsSoon, PageHead, When } from "../components/parts";
import { departures, type Departure } from "../lib/engine";
import type { Pattern } from "../lib/net";
import { useApp } from "../lib/store";
import { NotFound } from "./NotFound";

export function RouteView({ id }: { id: string }) {
  const { net, now, live, side, alerts } = useApp();
  const route = net?.routes.get(id);
  const [picked, setPicked] = useState<Side | null>(null);
  const [sign, setSign] = useState<string | null>(null);
  const patterns = useMemo(() => net?.patterns.filter((p) => p.route === id) ?? [], [net, id]);
  const crosses = patterns.some((p) => p.dir !== "local");
  const dir = picked ?? (side === "nj" ? "ny" : "nj");
  const running = patterns.filter((p) => !crosses || p.dir === dir);
  /** The busiest pattern for each destination. */
  const bySign = new Map<string, Pattern>();
  for (const p of [...running].sort((a, b) => b.trips.length - a.trips.length || b.stops.length - a.stops.length)) {
    const key = route?.mode === "rail" || route?.mode === "ferry" ? `${p.stops.length > 0 ? net!.stops.get(p.stops[0])!.name : ""}|${p.sign}` : p.sign;
    if (!bySign.has(key)) bySign.set(key, p);
  }
  // A stub trip that stays inside a longer one isn't its own choice.
  const choices = [...bySign].filter(([, p]) =>
    ![...bySign.values()].some((q) => q !== p && q.sign === p.sign && q.stops.length > p.stops.length && p.stops.every((s) => q.stops.includes(s))));
  const [, shown] = choices.find(([k]) => k === sign) ?? choices[0] ?? [];

  const next = useMemo(() => {
    const out = new Map<string, Departure>();
    if (!net || !shown) return out;
    for (const s of shown.stops) {
      const d = departures(net, live, s, now - 30_000, now + 3 * 3_600_000)
        .find((x) => x.pattern.route === id && x.pattern.dir === shown.dir && (x.pattern.sign === shown.sign));
      if (d) out.set(s, d);
    }
    return out;
  }, [net, live, now, shown, id]);

  if (!net) return null;
  if (!route) return <NotFound />;
  const here = (alerts?.alerts ?? []).filter((a) => a.mode === route.mode && (!a.routes.length || a.routes.includes(id)));

  return (
    <>
      <PageHead title={route.name} sub={<span class="chips"><Badge route={route} /> {route.mode === "bus" ? "NJ Transit bus" : route.mode === "ferry" ? "NY Waterway" : route.mode === "path" ? null : MODE_LABEL[route.mode]}</span>} />
      {crosses ? <DirectionTabs value={dir} onChange={(d) => { setPicked(d); setSign(null); }} /> : null}
      {choices.length > 1 ? (
        <label class="field">
          <span>Trips</span>
          <select value={sign ?? choices[0][0]} onChange={(e) => setSign(e.currentTarget.value)}>
            {choices.map(([k, p]) => (
              <option key={k} value={k}>{route.mode === "bus" ? p.sign : `${net.stops.get(p.stops[0])!.name} to ${p.sign}`}</option>
            ))}
          </select>
        </label>
      ) : null}
      <AlertsHere alerts={here} />
      <EndsSoon routes={[route]} />
      {route.mode === "rail" || route.mode === "bus" ? <p class="muted">Times are from the schedule. NJ Transit doesn't share live positions openly.</p> : null}
      {shown && !next.size ? <div class="notice"><span>No trips in the next three hours.</span></div> : null}
      {shown ? (
        <ol class="line" style={{ "--line": route.color }}>
          {shown.stops.map((s) => {
            const d = next.get(s);
            return (
              <li key={s}>
                <Link href={`/stop/${s}`}>
                  <span class="line__name">{net.stops.get(s)!.name}</span>
                  {d ? <When d={d} now={now} small /> : null}
                </Link>
              </li>
            );
          })}
        </ol>
      ) : <div class="empty"><strong>No trips in this direction</strong></div>}
    </>
  );
}
