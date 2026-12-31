import { MODE_LABEL, type Side } from "@config/network";
import { useMemo, useState } from "preact/hooks";
import { Link } from "wouter";
import { ModeIcon } from "../components/Icons";
import { AlertsHere, EndsSoon, Badge, DirectionTabs, PageHead, SaveButton, statusText, When } from "../components/parts";
import { departures } from "../lib/engine";
import { meters } from "../lib/geo";
import { nearest } from "../lib/net";
import { useApp } from "../lib/store";
import { NotFound } from "./NotFound";

const HOUR = 3_600_000;

export function StopView({ id }: { id: string }) {
  const { net, now, live, place, streets, side, alerts } = useApp();
  const stop = net?.stops.get(id);
  const [picked, setPicked] = useState<Side | null>(null);
  const [hours, setHours] = useState(2);
  const all = useMemo(
    () => (net && stop ? departures(net, live, stop.id, now - 30_000, now + hours * HOUR) : []),
    [net, stop, live, now, hours],
  );
  if (!net) return null;
  if (!stop) return <NotFound />;

  const calls = net.calls.get(id) ?? [];
  const dirs = new Set(calls.map((c) => c.pattern.dir));
  const both = dirs.has("ny") && dirs.has("nj") && stop.mode !== "bus";
  const dir = picked ?? (stop.side === "nj" ? "ny" : "nj");
  const list = both ? all.filter((d) => d.pattern.dir === dir) : all;
  const routes = [...new Set(calls.map((c) => c.pattern.route))].map((r) => net.routes.get(r)!);
  const here = (alerts?.alerts ?? []).filter((a) => a.mode === stop.mode && (!a.routes.length || a.routes.some((r) => routes.some((x) => x.id === r))));
  const near = nearest(net, stop, 350, (s) => s.id !== id && s.mode !== stop.mode && s.side === stop.side).filter(
    (n, i, arr) => arr.findIndex((m) => m.stop.mode === n.stop.mode) === i,
  );
  const distance = meters(place, stop);

  return (
    <>
      <PageHead title={stop.name} action={<SaveButton stop={stop} />}
        sub={<>{MODE_LABEL[stop.mode]}{stop.side === side && distance < 3000 ? ` · ${streets.walk(place, stop)} min walk` : ""}</>} />
      {both ? <DirectionTabs value={dir} onChange={setPicked} /> : null}
      <AlertsHere alerts={here} />
      <EndsSoon routes={routes} />
      {list.length ? (
        <ol class="rows">
          {list.map((d) => (
            <li key={d.key}>
              <Link class="row" href={`/route/${d.route.id}`}>
                <Badge route={d.route} />
                <span class="row__text"><span>{d.pattern.sign}</span><span class="muted">{statusText(d)}</span></span>
                <When d={d} now={now} />
              </Link>
            </li>
          ))}
        </ol>
      ) : <div class="empty"><strong>Nothing leaving in the next {hours} hours</strong></div>}
      {hours < 12 ? <button type="button" class="button button--quiet" onClick={() => setHours(hours + 4)}>Show later departures</button> : null}
      <a class="link" target="_blank" rel="noreferrer"
        href={`https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${stop.lat},${stop.lon}`}>Walking directions in Google Maps</a>
      {near.length ? (
        <section>
          <h2>Also nearby</h2>
          <div class="rows">
            {near.map(({ stop: s }) => (
              <Link key={s.id} class="row" href={`/stop/${s.id}`}>
                <span class="card__mode"><ModeIcon mode={s.mode} /></span>
                <span class="row__text"><span>{s.name}</span><span class="muted">{MODE_LABEL[s.mode]}</span></span>
                <span class="muted">{streets.walk(stop, s)} min walk</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
