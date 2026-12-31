import type { Alert } from "@config/live";
import { MODE_LABEL, type Side } from "@config/network";
import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import { Link, useLocation } from "wouter";
import type { Departure } from "../lib/engine";
import { endsSoon, localConnection, type Route, type Stop } from "../lib/net";
import { useApp } from "../lib/store";
import { clock, dateKey, minutesUntil } from "../lib/time";
import { Icon, ModeIcon } from "./Icons";

export function Badge({ route }: { route: Route }) {
  return (
    <span class="badge" style={{ background: route.color, color: route.text }}>
      {route.mode === "ferry" ? <ModeIcon mode="ferry" size={16} /> : null}
      {route.short}
    </span>
  );
}

/** Minutes for the next hour, then a clock time. Green with a dot only when the vehicle is tracked. */
export function When({ d, now, small }: { d: Departure; now: number; small?: boolean }) {
  const min = minutesUntil(d.at, now);
  const kind = d.canceled ? "is-canceled" : d.live ? "is-live" : "";
  const spoken = d.canceled ? "canceled" : d.live ? "live" : "scheduled";
  return (
    <span class={`when ${kind} ${small ? "when--small" : ""}`} aria-label={`${min < 60 ? `${min} minutes` : clock(d.at)}, ${spoken}`}>
      {d.live && !d.canceled ? <span class="dot" /> : null}
      {min < 60 ? <><b>{min || "Now"}</b>{min ? <small>min</small> : null}</> : <b class="when__clock">{clock(d.at)}</b>}
    </span>
  );
}

export function statusText(d: Departure): string {
  if (d.canceled) return `${clock(d.at)} canceled`;
  if (d.live && d.late && d.late >= 3) return `Live, ${d.late} min late`;
  return d.live ? "Live" : `Scheduled ${clock(d.at)}`;
}

/** One line and destination, with its next few times. */
export function DepartureGroup({ list, now }: { list: Departure[]; now: number }) {
  const { net, direction, place } = useApp();
  const [d, ...rest] = list;
  const connects = net && d.pattern.dir === "local" ? localConnection(net, place, direction, d.pattern, d.index) : undefined;
  const pathVia = connects?.mode === "path";
  return (
    <Link class="group" href={`/route/${d.route.id}`}>
      <Badge route={d.route} />
      <span class="group__text">
        {pathVia && direction === "ny" ? (
          <>
            <span class="group__sign">{connects.name} PATH</span>
            <span class="muted">{d.pattern.sign} line</span>
          </>
        ) : (
          <span class="group__sign">{d.pattern.sign}</span>
        )}
        {connects && !(pathVia && direction === "ny") ? (
          <span class="muted">Stops near {connects.name} {connects.mode === "path" ? "PATH" : "ferry"}</span>
        ) : null}
        <span class="muted">{statusText(d)}</span>
      </span>
      <span class="group__times">
        <When d={d} now={now} />
        {rest.length ? (
          <span class="group__rest">
            then {rest.slice(0, 2).map((r, i) => <>{i ? ", " : ""}<When d={r} now={now} small /></>)}
          </span>
        ) : null}
      </span>
    </Link>
  );
}

export function groupDepartures(list: Departure[]): Departure[][] {
  const groups = new Map<string, Departure[]>();
  for (const d of list) {
    // Both Journal Square to 33rd services end in the same place.
    const key = `${d.route.id}|${d.pattern.sign}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(d);
  }
  return [...groups.values()];
}

export function SaveButton({ stop }: { stop: Stop }) {
  const { saved, toggleSaved } = useApp();
  const on = saved.includes(stop.id);
  return (
    <button type="button" class={`icon-button ${on ? "is-on" : ""}`} aria-pressed={on} aria-label={`${on ? "Remove" : "Save"} ${stop.name}`}
      onClick={() => toggleSaved(stop.id)}>
      <Icon name="star" fill={on} />
    </button>
  );
}

export function StopCard({ stop, groups, now, walk }: { stop: Stop; groups: Departure[][]; now: number; walk?: number }) {
  return (
    <article class="card">
      <header class="card__head">
        <Link class="card__title" href={`/stop/${stop.id}`}>
          <span class="card__mode"><ModeIcon mode={stop.mode} /></span>
          <span class="card__names">
            <strong>{stop.name}</strong>
            <span class="muted">{MODE_LABEL[stop.mode]}{walk !== undefined ? ` · ${walk} min walk` : ""}</span>
          </span>
        </Link>
        <SaveButton stop={stop} />
      </header>
      {groups.length
        ? groups.map((g) => <DepartureGroup key={g[0].key} list={g} now={now} />)
        : <p class="card__empty">Nothing leaving in the next two hours.</p>}
    </article>
  );
}

export function DirectionTabs({ value, onChange, labels }: {
  value: Side; onChange: (s: Side) => void; labels?: Record<Side, string>;
}) {
  const names = labels ?? { ny: "To New York", nj: "To New Jersey" };
  return (
    <div class="tabs" role="group" aria-label="Direction">
      {(["ny", "nj"] as const).map((s) => (
        <button key={s} type="button" aria-pressed={value === s} onClick={() => onChange(s)}>{names[s]}</button>
      ))}
    </div>
  );
}

export function Notice({ children, action }: { children: ComponentChildren; action?: ComponentChildren }) {
  return <div class="notice" role="status"><span>{children}</span>{action}</div>;
}

export function AlertCard({ alert }: { alert: Alert }) {
  const { net } = useApp();
  const [open, setOpen] = useState(false);
  const long = alert.text.length > 150;
  return (
    <article class="alert">
      <span class="alert__icon"><Icon name="alert" size={20} /></span>
      <div class="alert__body">
        <span class="alert__routes">
          {alert.routes.length
            ? alert.routes.map((id) => net?.routes.get(id)).map((r) => r && <Badge key={r.id} route={r} />)
            : <strong>{MODE_LABEL[alert.mode]}</strong>}
          {alert.at ? <span class="muted">{new Date(alert.at).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" })}, {clock(alert.at)}</span> : null}
        </span>
        <p>{long && !open ? `${alert.text.slice(0, 140).trimEnd()}…` : alert.text}</p>
        {long ? <button type="button" class="link" onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</button> : null}
        {alert.url ? <a class="link" href={alert.url} target="_blank" rel="noreferrer">Official notice</a> : null}
      </div>
    </article>
  );
}

/** The newest alert, with a link to the rest. */
export function AlertsHere({ alerts }: { alerts: Alert[] }) {
  if (!alerts.length) return null;
  const [newest] = [...alerts].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return (
    <div>
      <AlertCard alert={newest} />
      {alerts.length > 1 ? <Link class="link" href="/alerts">See {alerts.length - 1} more {alerts.length === 2 ? "alert" : "alerts"}</Link> : null}
    </div>
  );
}

export function PageHead({ title, sub, action }: { title: ComponentChildren; sub?: ComponentChildren; action?: ComponentChildren }) {
  const [, go] = useLocation();
  const back = () => (history.length > 1 ? history.back() : go("/"));
  return (
    <div class="page-head">
      <button type="button" class="icon-button" aria-label="Back" onClick={back}><Icon name="back" /></button>
      <div class="page-head__text"><h1>{title}</h1>{sub ? <div class="muted">{sub}</div> : null}</div>
      {action}
    </div>
  );
}

const longDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Says when a route's trips are about to stop, or already have. */
export function EndsSoon({ routes }: { routes: Route[] }) {
  const { net, now } = useApp();
  const today = dateKey(now).replaceAll("-", "");
  const ending = useMemo(() => routes.flatMap((r) => (net && endsSoon(net, r.id, today)) || []).sort(), [net, today, routes.map((r) => r.id).join()]);
  // Say it only when everything here stops on the same day.
  if (ending.length !== routes.length || ending[0] !== ending[ending.length - 1]) return null;
  return ending[0] ? <Notice>The schedule has no trips here after {longDay(ending[0])}.</Notice> : null;
}

/** Says when the schedules are old enough to be wrong. */
export function OldSchedules() {
  const { info, now } = useApp();
  if (!info) return null;
  const ended = Object.entries(info.through).filter(([, day]) => day < dateKey(now)).map(([mode]) => MODE_LABEL[mode as Stop["mode"]]);
  const days = Math.floor((now - Date.parse(info.built)) / 86_400_000);
  if (ended.length) return <Notice>The {ended.join(" and ")} {ended.length === 1 ? "schedule" : "schedules"} we have ran out. Check with the agency before you go.</Notice>;
  return days >= 14 ? <Notice>These schedules are from {longDay(info.built.slice(0, 10))} and may be out of date.</Notice> : null;
}
