import type { BikeTrip } from "../lib/bikes";
import { clock } from "../lib/time";
import { BikeIcon } from "./Icons";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function BikeCard({ trip, at }: { trip: BikeTrip; at: number }) {
  const { from, to, station } = trip;
  return (
    <article class="card">
      <header class="card__head">
        <div class="card__title">
          <span class="card__mode"><BikeIcon /></span>
          <span class="card__names">
            <strong>Bike to {station.name} PATH</strong>
            <span class="muted">Citi Bike · {trip.walkOnly} min if you walk</span>
          </span>
        </div>
        <span class="bike__total"><b>{trip.total}</b> <small>min</small></span>
      </header>
      <div class="row">
        <span class="row__text"><span>Pick up at <strong>{from.name}</strong></span><span class="muted">{trip.walkTo} min walk</span></span>
        <span class="bike__count"><b>{count(from.bikes, "bike", "bikes")}</b>{from.electric ? <span class="muted">{from.electric} electric</span> : null}</span>
      </div>
      <div class="row">
        <span class="row__text"><span>Drop off at <strong>{to.name}</strong></span><span class="muted">{trip.ride} min ride, {trip.walkFrom} min walk</span></span>
        <span class="bike__count"><b>{count(to.spaces, "open dock", "open docks")}</b></span>
      </div>
      <p class="bike__note muted">Counts from {clock(at)}. Ride times are estimates.</p>
    </article>
  );
}
