import { type Map as MapLibre, Marker } from "maplibre-gl";
import type { Point } from "../lib/geo";

/** Drawn at this size and scaled, so zooming never repaints it. Matches .wave in app.css. */
const DRAWN_PX = 512;
const RADIUS_METERS = 600;
/** Still easy to spot when the whole area is in view. */
const SMALLEST_PX = 64;
/** Meters per pixel at the equator at zoom 0. */
const EQUATOR = 40_075_016.686 / 512;

/** Light that spreads from the rider's dot and fades. CSS moves it, so the map doesn't redraw. */
export function addWave(map: MapLibre) {
  const element = document.createElement("div");
  element.className = "wave";
  element.setAttribute("aria-hidden", "true");
  const scaler = document.createElement("div");
  scaler.append(document.createElement("i"), document.createElement("i"));
  element.append(scaler);
  const marker = new Marker({ element, anchor: "center" });
  let shown = false;
  const resize = () => {
    if (!shown) return;
    const metersPerPx = (EQUATOR * Math.cos((marker.getLngLat().lat * Math.PI) / 180)) / 2 ** map.getZoom();
    scaler.style.transform = `scale(${Math.max((2 * RADIUS_METERS) / metersPerPx, SMALLEST_PX) / DRAWN_PX})`;
  };
  map.on("zoom", resize);
  return (at: Point | null) => {
    if (at) marker.setLngLat([at.lon, at.lat]);
    if (at && !shown) marker.addTo(map);
    if (!at) marker.remove();
    shown = Boolean(at);
    resize();
  };
}
