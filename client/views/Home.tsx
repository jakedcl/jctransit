import type { Side } from "@config/network";
import { useMemo } from "preact/hooks";
import { Link } from "wouter";
import { Icon } from "../components/Icons";
import { DirectionTabs, groupDepartures, Notice, StopCard } from "../components/parts";
import { departures, type Departure } from "../lib/engine";
import { walkMinutes } from "../lib/geo";
import { nearest, servesDirection, type Net, type Stop } from "../lib/net";
import type { LiveIndex } from "../lib/engine";
import { useApp } from "../lib/store";

const WINDOW = 120 * 60_000;
const NEAR = 1600;
const NEAR_BUS = 500;

type Card = { stop: Stop; groups: Departure[][]; walk?: number };

/** Light rail stays in New Jersey, so going to New York only trips that reach a PATH or ferry stop count. */
function reachesCrossing(net: Net, d: Departure): boolean {
  const byCrossing = (id: string) =>
    nearest(net, net.stops.get(id)!, 350, (t) => t.side === "nj" && (t.mode === "path" || t.mode === "ferry")).length > 0;
  return !byCrossing(d.pattern.stops[d.index]) && d.pattern.stops.slice(d.index + 1).some(byCrossing);
}

function groupsAt(net: Net, live: LiveIndex | null, stop: Stop, dir: Side, now: number) {
  const groups = groupDepartures(
    departures(net, live, stop.id, now - 30_000, now + WINDOW).filter((d) => d.pattern.dir === dir || d.pattern.dir === "local"),
  );
  return stop.mode === "rail" && dir === "ny" ? groups.filter(([d]) => reachesCrossing(net, d)) : groups;
}

export function Home() {
  const { net, now, live, place, side, direction, setDirection, locate, findMe, saved, hidden, alerts } = useApp();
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
        .map((stop) => ({ stop, groups: groupsAt(net, live, stop, direction, now) }))
        .filter((c) => c.groups.length);
      const order = { path: 0, ferry: 1, rail: 2, bus: 3 };
      return { savedCards, cards: cards.sort((a, b) => order[a.stop.mode] - order[b.stop.mode] || a.stop.lat - b.stop.lat).slice(0, 12) };
    }
    const cards: Card[] = [];
    const shown = new Set<string>();
    for (const { stop, distance } of nearest(net, place, NEAR, (s) => s.side === side && usable(s))) {
      if (stop.mode === "bus" && stop.side === "nj" && distance > NEAR_BUS) continue;
      // Show each line at its closest stop only.
      const groups = groupsAt(net, live, stop, direction, now).filter(([d]) => {
        const key = stop.mode === "bus" ? `${d.route.id}|${d.pattern.dir}` : `${stop.mode}|${d.route.id}|${d.pattern.sign}`;
        if (stop.mode !== "path" && shown.has(key)) return false;
        return true;
      });
      for (const [d] of groups) shown.add(stop.mode === "bus" ? `${d.route.id}|${d.pattern.dir}` : `${stop.mode}|${d.route.id}|${d.pattern.sign}`);
      if (groups.length) cards.push({ stop, groups, walk: place.kind === "default" ? undefined : walkMinutes(distance) });
      if (cards.length >= 10) break;
    }
    return { cards, savedCards };
  }, [net, live, now, place, side, direction, crossing, saved, hidden]);

  if (!net) return null;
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
          {place.kind !== "gps" && crossing ? (
            <button type="button" class="link" disabled={locate === "finding"} onClick={() => findMe()}>
              {locate === "finding" ? "Finding you…" : "Use my location"}
            </button>
          ) : null}
        </div>
        {cards.map((c) => <StopCard key={c.stop.id} {...c} now={now} />)}
        {!cards.length ? (
          <div class="empty">
            <strong>Nothing leaving nearby</strong>
            <p>{hidden.length ? "Some services are hidden. Turn them back on with the layers button." : "No stops with service in the next two hours are within a 20 minute walk."}</p>
            <Link class="button" href="/plan">Plan a trip</Link>
          </div>
        ) : null}
      </section>
      <footer class="foot">
        <p>Unofficial app. Not run by PATH, NJ Transit or NY Waterway.</p>
        <Link class="link" href="/about">About and privacy</Link>
      </footer>
    </>
  );
}
