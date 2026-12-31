import { BUS_ROUTES } from "@config/network";
import { Fragment } from "preact";
import { useEffect, useMemo } from "preact/hooks";
import { useLocation, useSearch } from "wouter";
import { BikeBadge, BikeSteps } from "../components/BikeCard";
import { Icon } from "../components/Icons";
import { Badge, Notice, PageHead, When } from "../components/parts";
import { PlaceField } from "../components/PlaceField";
import { onStreets, plan, streetsNeeded, type Trip } from "../lib/planner";
import { useApp, type Place } from "../lib/store";
import { boxAround } from "../lib/streets";
import { clock, fromInput, minutesUntil, toInput } from "../lib/time";

const encode = (p: Place) => (p.kind === "gps" ? "me" : `${p.lat.toFixed(5)},${p.lon.toFixed(5)},${p.label}`);
function decode(value: string | null, me: Place): Place | null {
  if (value === "me") return me;
  const m = value?.match(/^(-?[\d.]+),(-?[\d.]+),(.+)$/);
  return m ? { lat: +m[1], lon: +m[2], label: m[3], kind: "picked" } : null;
}

export function usePlanParams() {
  const { place } = useApp();
  const search = useSearch();
  return useMemo(() => {
    const q = new URLSearchParams(search);
    return { from: decode(q.get("from"), place) ?? place, to: decode(q.get("to"), place), at: fromInput(q.get("at") ?? ""), pick: Number(q.get("trip") ?? 0) };
  }, [search, place]);
}

export function useTrips() {
  const { net, live, now, bikes, hidden, streets, loadStreets, settled } = useApp();
  const { from, to, at, pick } = usePlanParams();
  // Replan every half minute, not on every tick.
  const slot = Math.floor(now / 30_000) * 30_000;
  // Live times and dock counts say nothing about later trips.
  const later = Boolean(at && at > slot + 60_000 * 10);
  const docks = later || hidden.includes("bike") ? null : bikes;
  const biking = !later && !hidden.includes("bike");
  const boxes = useMemo(() => (net && to ? [from, to].flatMap((p) => streetsNeeded(net, p, biking)) : []), [net, from.lat, from.lon, to?.lat, to?.lon, biking]);
  useEffect(() => loadStreets(boxes), [boxes, loadStreets]);
  const ready = settled(boxes);
  const result = useMemo(() => (net && to && ready ? plan(net, later ? null : live, from, to, at ?? slot, docks, streets) : null), [net, live, from, to, at, slot, later, docks, streets, ready]);
  const trip = result?.trips[pick] ?? null;
  // Changing between two stations can happen away from both ends.
  useEffect(() => {
    if (trip && to) loadStreets(onStreets(trip, from, to).map((s) => boxAround([s.from, s.to])));
  }, [trip, from, to, loadStreets]);
  return { result, later, pick, trip, waiting: Boolean(net && to && !ready) };
}

const MODE_NOUN = { path: "PATH", ferry: "ferry", rail: "train", bus: "bus" };

function TripCard({ trip, best, open, onOpen, now }: { trip: Trip; best: boolean; open: boolean; onOpen: () => void; now: number }) {
  const total = Math.round((trip.arrive - trip.leave) / 60_000);
  const first = trip.legs[0].departure;
  return (
    <article class={`card trip ${open ? "is-open" : ""}`}>
      <button type="button" class="trip__head" aria-expanded={open} onClick={onOpen}>
        <span class="trip__lines">
          {trip.bikeTo ? <><BikeBadge /><Icon name="next" size={16} /></> : null}
          {trip.legs.map((l, i) => <Fragment key={i}>{i ? <Icon name="next" size={16} /> : null}<Badge route={l.departure.route} /></Fragment>)}
          {trip.bikeFrom ? <><Icon name="next" size={16} /><BikeBadge /></> : null}
          {best ? <span class="tag">Arrives first</span> : null}
        </span>
        <span class="trip__main">
          <strong>{clock(trip.leave)} – {clock(trip.arrive)}</strong>
          <span class="muted">{total} min in all · from {trip.legs[0].from.name}</span>
        </span>
        <span class="group__times">
          <When d={first} now={now} />
          <span class="muted">{minutesUntil(first.at, now) < 60 ? "until" : ""} {MODE_NOUN[first.route.mode]} leaves</span>
        </span>
      </button>
      {open ? (
        <ol class="steps">
          {trip.bikeTo ? <BikeSteps ride={trip.bikeTo} end={trip.legs[0].from.name} />
            : <li><Icon name="walk" size={20} /><span>Walk {trip.walkTo} min to {trip.legs[0].from.name}</span></li>}
          {trip.legs.map((l, i) => (
            <>
              {i && trip.transferWalk ? <li><Icon name="walk" size={20} /><span>Walk {trip.transferWalk} min to {l.from.name}</span></li> : null}
              {i && !trip.transferWalk ? <li><Icon name="swap" size={20} /><span>Change at {l.from.name}</span></li> : null}
              <li>
                <Badge route={l.departure.route} />
                <span>
                  <strong>{clock(l.departure.at)}</strong> toward {l.departure.pattern.sign}
                  <span class="muted"> ({l.departure.live ? "live" : "scheduled"})</span><br />
                  Get off at <strong>{l.to.name}</strong>, {clock(l.arrive)}
                </span>
              </li>
            </>
          ))}
          {trip.bikeFrom ? <BikeSteps ride={trip.bikeFrom} end="your destination" />
            : <li><Icon name="walk" size={20} /><span>Walk {trip.walkFrom} min to your destination</span></li>}
          {trip.next.length ? <li class="muted">Later: {trip.next.map((d) => clock(d.at)).join(", ")}</li> : null}
        </ol>
      ) : null}
    </article>
  );
}

export function Plan() {
  const { now, setPlace, hidden } = useApp();
  const { from, to, at } = usePlanParams();
  const { result, pick, later, waiting } = useTrips();
  const [, go] = useLocation();
  const update = (next: { from?: Place; to?: Place | null; at?: string; trip?: number }) => {
    const q = new URLSearchParams();
    q.set("from", encode(next.from ?? from));
    const dest = next.to === undefined ? to : next.to;
    if (dest) q.set("to", encode(dest));
    const time = next.at ?? (at ? toInput(at) : "");
    if (time) q.set("at", time);
    if (next.trip) q.set("trip", String(next.trip));
    go(`/plan?${q}`, { replace: true });
  };

  return (
    <>
      <PageHead title="Plan a trip" />
      <div class="planner">
        <PlaceField label="From" value={from} placeholder="Station or address" onPick={(p) => { setPlace(p); update({ from: p }); }} />
        <PlaceField key={to ? "set" : "empty"} label="To" value={to} placeholder="Station or address" autoFocus={!to} onPick={(p) => update({ to: p })} />
        {to ? (
          <button type="button" class="icon-button planner__swap" aria-label="Swap start and destination" onClick={() => update({ from: to, to: from })}><Icon name="swap" /></button>
        ) : null}
      </div>
      <div class="chips">
        {at ? (
          <>
            <label class="field field--inline">
              <span>Leave at</span>
              <input type="datetime-local" value={toInput(at)} min={toInput(now)} onChange={(e) => e.currentTarget.value && update({ at: e.currentTarget.value })} />
            </label>
            <button type="button" class="link" onClick={() => update({ at: "" })}>Leave now</button>
          </>
        ) : (
          <><span>Leaving now</span><button type="button" class="link" onClick={() => update({ at: toInput(now) })}>Change time</button></>
        )}
      </div>
      {waiting ? <p class="muted" role="status">Finding the best way…</p> : null}
      {result?.walkOnly ? <Notice>You could walk it in about {result.walkOnly} minutes.</Notice> : null}
      {result?.trips.map((t, i) => (
        <TripCard key={t.id} trip={t} best={i === 0} open={i === pick} now={now} onOpen={() => update({ trip: i })} />
      ))}
      {result && !result.trips.length && !result.walkOnly ? (
        <div class="empty">
          <strong>No trip found</strong>
          <p>This planner covers PATH, ferries, light rail and the {BUS_ROUTES.slice(0, -1).join(", ")} and {BUS_ROUTES.at(-1)} buses, with up to one change. It doesn't cover the subway.</p>
        </div>
      ) : null}
      {result?.trips.length ? <p class="muted">Walking times are estimates. Subway connections aren't included.{later && !hidden.includes("bike") ? " Citi Bike only shows for trips leaving now, since docks fill and empty through the day." : ""}</p> : null}
    </>
  );
}
