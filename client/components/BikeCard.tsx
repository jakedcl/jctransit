import { Link } from "wouter";
import type { BikeRide, BikeTrip } from "../lib/bikes";
import type { Departure } from "../lib/engine";
import { clock } from "../lib/time";
import { BikeIcon, Icon } from "./Icons";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function BikeBadge() {
  return <span class="badge badge--bike"><BikeIcon size={18} />Citi Bike</span>;
}

/** The three parts of a bike ride, in order, with what's at each dock now. */
export function BikeSteps({ ride, end }: { ride: BikeRide; end: string }) {
  const { from, to } = ride;
  return (
    <>
      <li><Icon name="walk" size={20} /><span>Walk {ride.walkTo} min to the <strong>{from.name}</strong> dock<br />
        <span class="muted">{count(from.bikes, "bike", "bikes")} there now{from.electric ? `, ${from.electric} electric` : ""}</span></span></li>
      <li><BikeIcon /><span>Ride {ride.ride} min to the <strong>{to.name}</strong> dock<br />
        <span class="muted">{count(to.spaces, "open spot", "open spots")} to park it now</span></span></li>
      <li><Icon name="walk" size={20} /><span>Walk {ride.walkFrom} min to {end}</span></li>
    </>
  );
}

/** Biking to PATH from here, and the trains it would catch. */
export function BikeCard({ trip, at, trains }: { trip: BikeTrip; at: number; trains: Departure[] }) {
  return (
    <article class="card">
      <header class="card__head">
        <div class="card__title">
          <span class="card__mode"><BikeIcon /></span>
          <span class="card__names">
            <strong>Citi Bike to {trip.station.name} PATH</strong>
            <span class="muted">{trip.total} min in all, {trip.walkOnly} min on foot</span>
          </span>
        </div>
      </header>
      <ol class="steps"><BikeSteps ride={trip} end="the station" /></ol>
      {trains.length ? (
        <p class="bike__trains">Leave now to catch the {trains.map((d, i) => <>{i ? " or the " : ""}<strong>{clock(d.at)}</strong> to {d.pattern.sign}</>)}.</p>
      ) : null}
      <p class="bike__note muted">Unlock bikes in the Citi Bike app. Counts from {clock(at)}; ride times are estimates.</p>
      <Link class="bike__plan link" href="/plan">Plan a whole trip<Icon name="next" size={18} /></Link>
    </article>
  );
}
