import { DEFAULT_PLACE } from "@config/network";
import { useLocation } from "wouter";
import { inArea, PICKED_SPOT, useApp } from "../lib/store";
import { Icon } from "./Icons";
import { Notice } from "./parts";
import { PlaceField } from "./PlaceField";

export function LocationMenu() {
  const { place, findMe, setMenu, setPicking } = useApp();
  const [, go] = useLocation();
  const picked = place.kind === "picked";
  return (
    <div class="layers">
      <div class="section-head"><h2>Your location</h2><button type="button" class="icon-button" aria-label="Close" onClick={() => setMenu(null)}><Icon name="close" /></button></div>
      <button type="button" class="layers__row" aria-current={place.kind === "gps" ? "true" : undefined} onClick={() => { setMenu(null); findMe(); go("/"); }}>
        <Icon name="locate" /><span>Use my location</span>{place.kind === "gps" ? <Icon name="check" /> : null}
      </button>
      <button type="button" class="layers__row" aria-current={picked ? "true" : undefined}
        onClick={() => { setMenu(null); setPicking(place.kind === "default" ? { ...DEFAULT_PLACE, kind: "picked" } : { ...place, label: picked ? place.label : PICKED_SPOT, kind: "picked" }); }}>
        <Icon name="pin" /><span>Pick another spot{picked ? <small class="muted">{place.label === PICKED_SPOT ? "Set on the map" : place.label}</small> : null}</span>{picked ? <Icon name="check" /> : null}
      </button>
    </div>
  );
}

/** Takes over the panel while the rider moves the pin on the map. */
export function SpotPicker({ spot }: { spot: { lat: number; lon: number; label: string } }) {
  const { setPlace, setPicking } = useApp();
  const [, go] = useLocation();
  const ok = inArea(spot);
  return (
    <div class="picker" role="dialog" aria-label="Pick another spot">
      <h2>Pick another spot</h2>
      <p class="muted">Tap the map or drag the pin. You can also search.</p>
      <div class="planner picker__search">
        <PlaceField label="Spot" value={{ ...spot, kind: "picked" }} placeholder="Station or address" onPick={setPicking} />
      </div>
      {ok ? null : <Notice>That spot is outside the area this app covers.</Notice>}
      <div class="picker__actions">
        <button type="button" class="button button--quiet" onClick={() => setPicking(null)}>Cancel</button>
        <button type="button" class="button" disabled={!ok} onClick={() => { setPlace({ ...spot, kind: "picked", pinned: true }); setPicking(null); go("/"); }}>Use this spot</button>
      </div>
    </div>
  );
}
