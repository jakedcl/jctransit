import type { Side } from "@config/network";
import { useMemo } from "preact/hooks";
import { Link } from "wouter";
import { BikeCard } from "../components/BikeCard";
import { Icon } from "../components/Icons";
import { DirectionTabs, groupDepartures, Notice, StopCard } from "../components/parts";
import { bikeToPath } from "../lib/bikes";
import { departures, type Departure } from "../lib/engine";
import { walkMinutes, type Point } from "../lib/geo";
import { connectionAfter, headsToNewYork, nearest, servesDirection, type Net, type Stop } from "../lib/net";
import type { LiveIndex } from "../lib/engine";
import { useApp } from "../lib/store";

const WINDOW = 120 * 60_000;
const NEAR = 1600;
const NEAR_BUS = 500;

type Card = { stop: Stop; groups: Departure[][]; walk?: number };

function groupsAt(net: Net, live: LiveIndex | null, stop: Stop, dir: Side, now: number) {
  return groupDepartures(
    departures(net, live, stop.id, now - 30_000, now + WINDOW).filter((d) => d.pattern.dir === dir || d.pattern.dir === "local"),
  );
}

/** Light rail and local buses stay in New Jersey, so toward New York they only help if they reach PATH or a ferry. */
function helps(net: Net, from: Point, dir: Side, d: Departure): boolean {
  if (d.pattern.dir !== "local") return true;
  const connection = connectionAfter(net, d.pattern, d.index);
  return dir === "ny" && connection !== undefined && headsToNewYork(net, from, connection);
}

/** One line going one useful way. Local buses run both ways under one direction, so go by where they connect. */
function lineKey(net: Net, stop: Stop, d: Departure): string {
  if (stop.mode !== "bus") return `${stop.mode}|${d.route.id}|${d.pattern.sign}`;
  return `${d.route.id}|${connectionAfter(net, d.pattern, d.index)?.id ?? d.pattern.dir}`;
}

export function Home() {
  const { net, now, live, place, side, direction, setDirection, locate, findMe, saved, hidden, alerts, bikes, bikesAt, bikesFailed, setMenu } = useApp();
  const crossing = direction !== side;

  const { cards, savedCards } = useMemo(() => {
    if (!net) return { cards: [] as Card[], savedCards: [] as Card[] };
    const savedCards = saved.flatMap((id) => {
      const stop = net.stops.get(id);
      return stop ? [{ stop, groups: groupsAt(net, live, stop, stop.side === "nj" ? "ny" : "nj", now) }] : [];
    });
    const usable = (s: Stop) => !hidden.includes(s.mode) && !saved.includes(s.id) && servesDirection(net, s.id, direction);
    if (!crossing) {
      // Heading home: list the places to leave from on the other side of the river.
      const cards = [...net.stops.values()]
        .filter((s) => s.side !== direction && s.mode !== "rail" && usable(s))
        .map((stop) => ({ stop, groups: groupsAt(net, live, stop, direction, now).filter(([d]) => d.pattern.dir !== "local") }))
        .filter((c) => c.groups.length);
      const order = { path: 0, ferry: 1, rail: 2, bus: 3 };
      return { savedCards, cards: cards.sort((a, b) => order[a.stop.mode] - order[b.stop.mode] || a.stop.lat - b.stop.lat).slice(0, 12) };
    }
    const cards: Card[] = [];
    const shown = new Set<string>();
    for (const { stop, distance } of nearest(net, place, NEAR, (s) => s.side === side && usable(s))) {
      if (stop.mode === "bus" && stop.side === "nj" && distance > NEAR_BUS) continue;
      // Show each line at its closest stop only.
      const groups = groupsAt(net, live, stop, direction, now)
        .filter(([d]) => helps(net, place, direction, d))
        .filter(([d]) => stop.mode === "path" || !shown.has(lineKey(net, stop, d)));
      for (const [d] of groups) shown.add(lineKey(net, stop, d));
      if (groups.length) cards.push({ stop, groups, walk: place.kind === "default" ? undefined : walkMinutes(distance) });
      if (cards.length >= 10) break;
    }
    return { cards, savedCards };
  }, [net, live, now, place, side, direction, crossing, saved, hidden]);

  const biking = crossing && side === "nj" && !hidden.includes("bike");
  const bike = useMemo(() => (net && bikes && biking ? bikeToPath(net, bikes, place) : null), [net, bikes, biking, place]);

  // The next train each way that a rider leaving now by bike would make.
  const trains = useMemo(() => {
    if (!net || !bike) return [];
    const ready = now + (bike.total + 1) * 60_000;
    return groupDepartures(departures(net, live, bike.station.id, ready, ready + 45 * 60_000).filter((d) => !d.canceled && d.pattern.dir === "ny"))
      .map(([d]) => d).sort((a, b) => a.at - b.at).slice(0, 2);
  }, [net, live, bike, now]);

  if (!net) return null;
  // Sits just above the PATH station it leads to.
  const bikeAt = bike ? cards.findIndex((c) => c.stop.id === bike.station.id) : -1;
  const bikeCard = bike && bikesAt ? <BikeCard key="bike" trip={bike} at={bikesAt} trains={trains} /> : null;
  const alertCount = alerts?.alerts.length ?? 0;
  const pathAlert = alerts?.alerts.find((a) => a.mode === "path" && !hidden.includes("path"));

  return (
    <>
      <DirectionTabs value={direction} onChange={setDirection} labels={{ ny: "To New York", nj: "To Jersey City" }} />
      {locate === "denied" ? <Notice>Location is off for this site. Allow it in your browser, or search for a place.</Notice> : null}
      {locate === "far" ? <Notice>You're outside the area this app covers, so it's showing {place.label}.</Notice> : null}
      {alertCount ? (
        <Link class="alert-strip" href="/alerts">
          <Icon name="alert" size={20} />
          <span>{pathAlert ? pathAlert.text : `${alertCount} service ${alertCount === 1 ? "alert" : "alerts"}`}</span>
          <Icon name="next" size={18} />
        </Link>
      ) : null}
      {savedCards.length ? (
        <section>
          <h2>Saved</h2>
          {savedCards.map((c) => <StopCard key={c.stop.id} {...c} now={now} />)}
        </section>
      ) : null}
      <section>
        <div class="section-head">
          <h2>{!crossing ? (direction === "nj" ? "Leaving New York" : "Leaving New Jersey") : place.kind === "gps" ? "Near you" : `Near ${place.label}`}</h2>
          {crossing && place.kind !== "default" ? (
            <button type="button" class="link" onClick={() => setMenu("location")}>Change</button>
          ) : crossing ? (
            <button type="button" class="link" disabled={locate === "finding"} onClick={() => findMe()}>
              {locate === "finding" ? "Finding you…" : "Use my location"}
            </button>
          ) : null}
        </div>
        {cards.map((c, i) => <>{i === bikeAt ? bikeCard : null}<StopCard key={c.stop.id} {...c} now={now} /></>)}
        {bikeAt < 0 ? bikeCard : null}
        {biking && bikesFailed && place.kind !== "default" ? <p class="muted">Citi Bike counts aren't loading right now.</p> : null}
        {!cards.length ? (
          <div class="empty">
            <strong>Nothing leaving nearby</strong>
            <p>{hidden.length ? "Some services are hidden. Turn them back on with the layers button." : "No stops with service in the next two hours are within a 20 minute walk."}</p>
            <Link class="button" href="/plan">Plan a trip</Link>
          </div>
        ) : null}
      </section>
      <footer class="foot">
        <p>Unofficial app. Not run by PATH, NJ Transit, NY Waterway or Citi Bike.</p>
        <Link class="link" href="/about">About and privacy</Link>
      </footer>
    </>
  );
}
