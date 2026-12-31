import "maplibre-gl/dist/maplibre-gl.css";
import type { Mode } from "@config/network";
import { MODE_LABEL } from "@config/network";
import {
  AttributionControl, GeoJSONSource, LngLatBounds, Map as MapLibre, Marker, Popup, setWorkerUrl, type ExpressionSpecification, type FilterSpecification,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useLocation, useRoute } from "wouter";
import { BIKE_GLYPH, MODE_GLYPH } from "../components/Icons";
import { mapStyle, placeLabelLayers } from "../lib/basemap";
import { PICKED_SPOT, useApp } from "../lib/store";
import { clock } from "../lib/time";
import { boatHeading, estimateTrains, trackIndex } from "../lib/trains";
import { getJson } from "../lib/data";
import { onStreets } from "../lib/planner";
import { usePlanParams, useTrips } from "../views/Plan";
import { addWave } from "./wave";

setWorkerUrl(workerUrl);

type Shapes = GeoJSON.FeatureCollection<GeoJSON.LineString, { route: string; mode: Mode; offset?: number; pair?: string }>;
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const LINES = ["line-bus", "line-ferry", "line-rail", "line-path"];
const BIKE_BLUE = "#0067b1";
const LOCATION_BLUE = "#1a73f0";
const zoomed = (...stops: number[]) => ["interpolate", ["linear"], ["zoom"], ...stops] as unknown as ExpressionSpecification;
/** Both Journal Square to 33rd services share one drawn line. */
const drawn = (route: string) => (route === "ATW" ? "YEL" : route);

/** SimBus's marker: an arrowhead tucked behind a disc. The symbol inside stays upright. */
function vehicleImage(mode: "path" | "ferry", color: string, ink: string, heading: number | null): ImageData {
  const size = 112;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  c.translate(size / 2, size / 2);
  c.lineJoin = "round";
  c.strokeStyle = "#ffffff";
  if (heading !== null) {
    c.save();
    c.rotate((heading * Math.PI) / 180);
    c.scale(1.75, 1.75);
    c.translate(-16, -16);
    const arrow = new Path2D("M16 -12 L30.5 8 L16 3.5 L1.5 8 Z");
    c.lineWidth = 3;
    c.stroke(arrow);
    c.fillStyle = color;
    c.fill(arrow);
    c.restore();
  }
  c.beginPath();
  c.arc(0, 0, 26, 0, Math.PI * 2);
  c.fillStyle = color;
  c.fill();
  c.lineWidth = 5;
  c.stroke();
  c.translate(-18, -18);
  c.scale(1.5, 1.5);
  c.lineWidth = 2;
  c.lineCap = c.lineJoin = "round";
  c.strokeStyle = ink;
  c.stroke(new Path2D(MODE_GLYPH[mode]));
  return c.getImageData(0, 0, size, size);
}

/** A map pin with a bike in it. Gray when there's nothing to ride. */
function bikeImage(color: string): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 78;
  const c = canvas.getContext("2d")!;
  c.lineCap = c.lineJoin = "round";
  const pin = new Path2D("M32 75 C24 63 5 50 5 31 A27 27 0 1 1 59 31 C59 50 40 63 32 75 Z");
  c.fillStyle = color;
  c.fill(pin);
  c.strokeStyle = "#ffffff";
  c.lineWidth = 4;
  c.stroke(pin);
  c.translate(11, 9);
  c.scale(1.75, 1.75);
  c.lineWidth = 1.9;
  c.stroke(new Path2D(BIKE_GLYPH));
  return c.getImageData(0, 0, 64, 78);
}

const text = (tag: string, value: string) => {
  const el = document.createElement(tag);
  el.textContent = value;
  return el;
};

export default function MapView() {
  const { net, live, place, hidden, bikes, streets, shapesUrl, picking, setPicking } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [shapes, setShapes] = useState<Shapes | null>(null);
  const [, go] = useLocation();
  const goRef = useRef(go);
  goRef.current = go;
  const [, stopMatch] = useRoute("/stop/:id");
  const [, routeMatch] = useRoute("/route/:id");
  const [onPlan] = useRoute("/plan");
  const stopId = stopMatch?.id;
  const routeId = routeMatch?.id;
  const { trip } = useTrips();
  const ends = usePlanParams();
  const shownTrip = onPlan ? trip : null;
  const tripKey = shownTrip ? shownTrip.legs.map((l) => `${l.from.id}>${l.to.id}`).join() + (shownTrip.bikeTo?.from.id ?? "") + (shownTrip.bikeFrom?.to.id ?? "") + [ends.from.lat, ends.from.lon, ends.to?.lat, ends.to?.lon].join() : "";
  const tracks = useMemo(() => (shapes ? trackIndex(shapes) : null), [shapes]);
  const latest = useRef({ net, live, hidden, routeId, tracks, picking });
  latest.current = { net, live, hidden, routeId, tracks, picking };

  useEffect(() => {
    let gone = false;
    let m: MapLibre;
    try {
      m = new MapLibre({
        container: box.current!, style: mapStyle, center: [-74.036, 40.727], zoom: 12.3, minZoom: 9.5, maxZoom: 18,
        maxBounds: [[-74.6, 40.4], [-73.6, 41.05]], attributionControl: false, dragRotate: false, pitchWithRotate: false,
      });
    } catch {
      setFailed(true);
      return;
    }
    map.current = m;
    m.touchZoomRotate.disableRotation();
    m.addControl(new AttributionControl({ compact: true }), "bottom-right");
    const resize = new ResizeObserver(() => m.resize());
    resize.observe(box.current!);
    m.on("load", () => {
      if (gone) return;
      // Start with the map credits folded behind their "i" button.
      box.current?.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      setReady(true);
    });
    return () => {
      gone = true;
      resize.disconnect();
      m.remove();
      map.current = null;
      wave.current = null;
    };
  }, []);

  useEffect(() => {
    if (!shapesUrl || shapes) return;
    let gone = false;
    getJson<Shapes>(shapesUrl).then((s) => !gone && setShapes(s), () => !gone && setFailed(true));
    return () => void (gone = true);
  }, [shapesUrl]);

  // Add the network once the basemap, schedule and shapes are all here.
  const [drawnUp, setDrawnUp] = useState(false);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !net || !shapes || m.getSource("lines")) return;
    const color = (id: string) => net.routes.get(id)!.color;
    m.addSource("lines", {
      type: "geojson",
      data: { ...shapes, features: shapes.features.filter((f) => net.routes.has(f.properties.route)).map((f) => ({ ...f, properties: { ...f.properties, color: color(f.properties.route) } })) },
    });
    m.addSource("stops", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: [...net.stops.values()].map((s) => ({
          type: "Feature",
          properties: { id: s.id, name: s.name, mode: s.mode, routes: [...new Set((net.calls.get(s.id) ?? []).map((c) => drawn(c.pattern.route)))] },
          geometry: { type: "Point", coordinates: [s.lon, s.lat] },
        })),
      },
    });
    for (const id of ["vehicles", "me", "trip", "bikes"]) m.addSource(id, { type: "geojson", data: EMPTY });

    const line = (mode: Mode, width: ExpressionSpecification, extra = {}, minzoom = 0) => {
      const filter: FilterSpecification = ["==", ["get", "mode"], mode];
      const offset: ExpressionSpecification = ["*", ["coalesce", ["get", "offset"], 0], 4];
      const layout = { "line-cap": "round", "line-join": "round" } as const;
      if (mode !== "ferry" && mode !== "bus") {
        m.addLayer({ id: `edge-${mode}`, type: "line", source: "lines", filter, minzoom, layout, paint: { "line-color": "#ffffff", "line-width": zoomed(10, 4, 13, 8, 16, 11), "line-offset": offset } });
      }
      m.addLayer({ id: `line-${mode}`, type: "line", source: "lines", filter, minzoom, layout, paint: { "line-color": ["get", "color"], "line-width": width, "line-offset": offset, ...extra } });
    };
    line("bus", zoomed(11, 1, 14, 2.5), { "line-opacity": 0.45 }, 11);
    line("ferry", zoomed(10, 1.5, 14, 3));
    line("rail", zoomed(10, 2, 13, 3, 16, 5));
    line("path", zoomed(10, 2.5, 13, 4, 16, 5));
    m.addLayer({ id: "trip-edge", type: "line", source: "trip", filter: ["==", ["get", "kind"], "ride"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 10 } });
    m.addLayer({
      id: "trip-ride", type: "line", source: "trip", filter: ["==", ["get", "kind"], "ride"], layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["get", "color"], "line-width": 6 },
    });
    m.addLayer({
      id: "trip-street-edge", type: "line", source: "trip", filter: ["in", ["get", "kind"], ["literal", ["walk", "bike"]]], layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": 8 },
    });
    m.addLayer({
      id: "trip-walk", type: "line", source: "trip", filter: ["==", ["get", "kind"], "walk"], layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#14284b", "line-width": 5, "line-dasharray": [0.1, 1.6] },
    });
    m.addLayer({
      id: "trip-bike", type: "line", source: "trip", filter: ["==", ["get", "kind"], "bike"], layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": BIKE_BLUE, "line-width": 5, "line-dasharray": [2, 1.6] },
    });
    const isBus: ExpressionSpecification = ["==", ["get", "mode"], "bus"];
    m.addLayer({
      id: "stops-bus", type: "circle", source: "stops", minzoom: 13.5, filter: isBus,
      paint: { "circle-radius": zoomed(13.5, 2.5, 17, 6), "circle-color": "#ffffff", "circle-stroke-color": "#4c5661", "circle-stroke-width": 1.5 },
    });
    m.addLayer({
      id: "stops-main", type: "circle", source: "stops", filter: ["!", isBus],
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, ["match", ["get", "mode"], "rail", 1.5, 3], 13, ["match", ["get", "mode"], "rail", 3.5, 5.5], 17, 9],
        "circle-color": "#ffffff", "circle-stroke-width": 2,
        "circle-stroke-color": ["match", ["get", "mode"], "ferry", "#0a7ea4", "rail", "#008080", "#14284b"],
      },
    });
    m.addLayer({
      id: "stop-picked", type: "circle", source: "stops", filter: ["==", ["get", "id"], ""],
      paint: { "circle-radius": 11, "circle-color": "#14284b", "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 },
    });
    const labels = (id: string, filter: FilterSpecification, minzoom: number, size: number) => m.addLayer({
      id, type: "symbol", source: "stops", minzoom, filter,
      layout: {
        "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": size, "text-max-width": 9,
        "text-variable-anchor": ["left", "right", "top", "bottom"], "text-radial-offset": 0.9, "text-justify": "auto",
      },
      paint: { "text-color": "#14284b", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
    });
    labels("name-bus", isBus, 15.5, 11);
    labels("name-rail", ["==", ["get", "mode"], "rail"], 13.6, 11);
    labels("name-ferry", ["==", ["get", "mode"], "ferry"], 12.8, 11.5);
    labels("name-path", ["==", ["get", "mode"], "path"], 11.3, 12.5);
    m.addImage("dock", bikeImage(BIKE_BLUE), { pixelRatio: 2 });
    m.addImage("dock-empty", bikeImage("#8b8796"), { pixelRatio: 2 });
    m.addLayer({
      id: "bikes", type: "symbol", source: "bikes", minzoom: 13.5,
      layout: {
        "icon-image": ["case", [">", ["get", "bikes"], 0], "dock", "dock-empty"], "icon-anchor": "bottom", "icon-size": zoomed(13.5, 0.55, 16, 1),
        "icon-allow-overlap": true, "icon-ignore-placement": true,
        // Counts join the pins once there's room to read them.
        "text-field": ["step", ["zoom"], "", 15, ["concat", ["to-string", ["get", "bikes"]], ["case", ["==", ["get", "bikes"], 1], " bike", " bikes"]]],
        "text-font": ["Noto Sans Bold"], "text-size": 11, "text-anchor": "top", "text-offset": [0, 0.1], "text-optional": true,
      },
      paint: { "text-color": BIKE_BLUE, "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
    });
    m.addLayer({
      id: "me", type: "circle", source: "me",
      paint: { "circle-radius": 8, "circle-color": LOCATION_BLUE, "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 },
    });
    m.addLayer({
      id: "vehicles", type: "symbol", source: "vehicles",
      layout: { "icon-image": ["get", "icon"], "icon-size": zoomed(10, 0.5, 13, 0.8, 16, 1.05), "icon-allow-overlap": true, "icon-ignore-placement": true },
    });
    for (const layer of placeLabelLayers) m.addLayer(layer);

    const popup = new Popup({ closeButton: false, offset: 16, maxWidth: "240px" });
    m.on("click", (e) => {
      if (latest.current.picking) {
        popup.remove();
        return setPicking({ lat: e.lngLat.lat, lon: e.lngLat.lng, label: PICKED_SPOT, kind: "picked" });
      }
      const near = (layers: string[], r: number) =>
        m.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers })[0];
      const vehicle = near(["vehicles"], 10);
      if (vehicle) {
        const body = document.createElement("div");
        body.append(text("strong", vehicle.properties.title), text("div", vehicle.properties.detail), text("small", vehicle.properties.note));
        popup.setLngLat((vehicle.geometry as GeoJSON.Point).coordinates as [number, number]).setDOMContent(body).addTo(m);
        return;
      }
      popup.remove();
      const stop = near(["stops-main", "stops-bus"], 14);
      if (stop) return goRef.current(`/stop/${stop.properties.id}`);
      const bike = near(["bikes"], 6);
      if (bike) {
        const { name, bikes, electric, spaces } = bike.properties;
        const body = document.createElement("div");
        body.append(text("strong", name), text("div", `${bikes} ${bikes === 1 ? "bike" : "bikes"} to ride${electric ? `, ${electric} electric` : ""}`), text("div", `${spaces} open ${spaces === 1 ? "spot" : "spots"} to park one`), text("small", "Citi Bike dock"));
        popup.setLngLat((bike.geometry as GeoJSON.Point).coordinates as [number, number]).setDOMContent(body).addTo(m);
        return;
      }
      const route = near(LINES, 6);
      if (route) goRef.current(`/route/${route.properties.route}`);
    });
    for (const layer of ["vehicles", "stops-main", "stops-bus", "bikes", ...LINES]) {
      m.on("mouseenter", layer, () => { m.getCanvas().style.cursor = "pointer"; });
      m.on("mouseleave", layer, () => { m.getCanvas().style.cursor = ""; });
    }
    setDrawnUp(true);
  }, [ready, net, shapes]);

  // Trains and boats, once a second.
  useEffect(() => {
    if (!drawnUp) return;
    const draw = () => {
      const m = map.current;
      const { net, live, hidden, routeId, tracks } = latest.current;
      if (!m || !net || document.hidden) return;
      const features: GeoJSON.Feature[] = [];
      const add = (lon: number, lat: number, properties: object) => features.push({ type: "Feature", properties, geometry: { type: "Point", coordinates: [lon, lat] } });
      // One image per line and direction, drawn the first time it's needed.
      const icon = (route: string, heading: number | null) => {
        const r = net.routes.get(route)!;
        const turn = heading === null ? null : (Math.round(heading / 10) * 10) % 360;
        const id = `${route}@${turn}`;
        if (!m.hasImage(id)) m.addImage(id, vehicleImage(r.mode === "ferry" ? "ferry" : "path", r.color, r.text, turn), { pixelRatio: 2 });
        return id;
      };
      const wanted = (route: string) => !routeId || drawn(routeId) === drawn(route);
      if (live?.data.path && tracks && !hidden.includes("path")) {
        for (const t of estimateTrains(net, live.data.path, tracks, Date.now())) {
          if (!wanted(t.route)) continue;
          const min = Math.max(0, Math.round((t.at - Date.now()) / 60_000));
          add(t.lon, t.lat, {
            icon: icon(t.route, t.heading), title: `PATH to ${net.patterns.find((p) => p.route === t.route && p.dir === t.dir)!.sign}`,
            detail: `${net.stops.get(t.next)!.name} ${min ? `in ${min} min` : "now"}`, note: "Estimated position",
          });
        }
      }
      if (live?.data.ferry && !hidden.includes("ferry")) {
        for (const b of live.data.ferry.boats) {
          const pattern = b.trip ? live.boatPattern.get(b.trip) : undefined;
          if (!pattern || !wanted(pattern.route)) continue;
          add(b.lon, b.lat, { icon: icon(pattern.route, tracks ? boatHeading(net, live, b, tracks, Date.now()) : b.bearing), title: b.name, detail: `Ferry to ${pattern.sign}`, note: `Live position at ${clock(b.at)}` });
        }
      }
      (m.getSource("vehicles") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
    };
    draw();
    const timer = setInterval(draw, 1000);
    return () => clearInterval(timer);
  }, [drawnUp, live, hidden, routeId]);

  useEffect(() => {
    if (!drawnUp) return;
    (map.current?.getSource("bikes") as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: (hidden.includes("bike") ? [] : bikes ?? []).map(({ lat, lon, ...d }) => ({ type: "Feature", properties: d, geometry: { type: "Point", coordinates: [lon, lat] } })),
    });
  }, [drawnUp, bikes, hidden]);

  // Which services show, and which line or stop is picked.
  useEffect(() => {
    const m = map.current;
    if (!drawnUp || !m || !net) return;
    const picked = routeId ? drawn(routeId) : null;
    const pickedMode = routeId ? net.routes.get(routeId)?.mode : undefined;
    for (const mode of Object.keys(MODE_LABEL) as Mode[]) {
      const visibility = hidden.includes(mode) && pickedMode !== mode ? "none" : "visible";
      for (const id of [`line-${mode}`, `edge-${mode}`, `name-${mode}`]) if (m.getLayer(id)) m.setLayoutProperty(id, "visibility", visibility);
      const base = mode === "bus" ? 0.45 : 1;
      const faded = shownTrip ? 0.2 : 0.18;
      m.setPaintProperty(`line-${mode}`, "line-opacity", picked ? ["case", ["==", ["get", "route"], picked], 1, faded * base] : shownTrip ? faded : base);
    }
    m.setLayoutProperty("stops-bus", "visibility", hidden.includes("bus") && pickedMode !== "bus" ? "none" : "visible");
    m.setFilter("stops-main", ["all", ["!=", ["get", "mode"], "bus"], ["!", ["in", ["get", "mode"], ["literal", hidden]]]]);
    const stopFade: ExpressionSpecification | number = picked ? ["case", ["in", picked, ["get", "routes"]], 1, 0.2] : 1;
    for (const id of ["stops-main", "stops-bus"]) {
      m.setPaintProperty(id, "circle-opacity", stopFade);
      m.setPaintProperty(id, "circle-stroke-opacity", stopFade);
    }
    m.setFilter("stop-picked", ["==", ["get", "id"], stopId ?? ""]);
  }, [drawnUp, net, hidden, routeId, stopId, Boolean(shownTrip)]);

  useEffect(() => {
    if (!drawnUp) return;
    (map.current?.getSource("me") as GeoJSONSource | undefined)?.setData({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [place.lon, place.lat] } });
  }, [drawnUp, place]);

  const wave = useRef<ReturnType<typeof addWave> | null>(null);
  useEffect(() => {
    if (!drawnUp || !map.current) return;
    wave.current ??= addWave(map.current);
    wave.current(picking ? null : place);
  }, [drawnUp, place, Boolean(picking)]);

  // The pin for setting a location by hand.
  const pin = useRef<Marker | null>(null);
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    if (!picking) {
      pin.current?.remove();
      pin.current = null;
      return;
    }
    const at: [number, number] = [picking.lon, picking.lat];
    if (!pin.current) {
      const marker = new Marker({ color: "#c8102e", draggable: true, scale: 1.2 }).setLngLat(at).addTo(m);
      marker.on("dragend", () => {
        const { lat, lng } = marker.getLngLat();
        setPicking({ lat, lon: lng, label: PICKED_SPOT, kind: "picked" });
      });
      pin.current = marker;
      m.easeTo({ center: at, zoom: Math.max(m.getZoom(), 14), duration: 0 });
    } else {
      pin.current.setLngLat(at);
      if (!m.getBounds().contains(at)) m.easeTo({ center: at, duration: 0 });
    }
  }, [ready, picking]);

  // Draw the chosen trip.
  useEffect(() => {
    const source = map.current?.getSource("trip") as GeoJSONSource | undefined;
    if (!source || !shapes) return;
    if (!shownTrip) return void source.setData(EMPTY);
    const features = shownTrip.legs.map((leg): GeoJSON.Feature => {
      const { pattern, index, route } = leg.departure;
      const coordinates: [number, number][] = [];
      for (let i = index + 1; i <= leg.exit; i++) {
        const a = net!.stops.get(pattern.stops[i - 1])!;
        const b = net!.stops.get(pattern.stops[i])!;
        coordinates.push(...(tracks?.get(`${a.id}>${b.id}`) ?? between(shapes, route.id, [a.lon, a.lat], [b.lon, b.lat])));
      }
      return { type: "Feature", properties: { kind: "ride", color: route.color }, geometry: { type: "LineString", coordinates } };
    });
    for (const { how, from, to } of onStreets(shownTrip, ends.from, ends.to!)) {
      const coordinates = streets.route(from, to, how)?.line ?? [[from.lon, from.lat], [to.lon, to.lat]];
      features.push({ type: "Feature", properties: { kind: how === "ride" ? "bike" : "walk" }, geometry: { type: "LineString", coordinates } });
    }
    source.setData({ type: "FeatureCollection", features });
  }, [drawnUp, tripKey, shapes, streets]);

  // Move the map to whatever the panel is showing.
  useEffect(() => {
    const m = map.current;
    if (!drawnUp || !m || !net || !shapes) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fit = (points: [number, number][]) => {
      if (!points.length) return;
      const bounds = points.reduce((b, p) => b.extend(p), new LngLatBounds(points[0], points[0]));
      m.fitBounds(bounds, { padding: 44, maxZoom: 15, duration: calm ? 0 : 600 });
    };
    if (stopId) {
      const s = net.stops.get(stopId);
      if (s) m.easeTo({ center: [s.lon, s.lat], zoom: Math.max(m.getZoom(), 14.5), duration: calm ? 0 : 600 });
    } else if (routeId) {
      fit(net.patterns.filter((p) => p.route === routeId).flatMap((p) => p.stops).map((id) => net.stops.get(id)!).map((s) => [s.lon, s.lat]));
    } else if (shownTrip) {
      const points = [...shownTrip.legs, shownTrip.bikeTo, shownTrip.bikeFrom].flatMap((l) => (l ? [l.from, l.to] : []));
      fit([...points, ends.from, ends.to!].map((p) => [p.lon, p.lat]));
    } else if (!onPlan) {
      m.easeTo({ center: [place.lon, place.lat], zoom: 14, duration: calm ? 0 : 600 });
    }
  }, [drawnUp, stopId, routeId, tripKey, onPlan, place.lat, place.lon]);

  return (
    <>
      <div ref={box} class="map" role="region" aria-label="Map of trains, ferries and buses" />
      {failed ? <p class="map__failed">The map couldn't load. Times still work.</p> : null}
    </>
  );
}

/** The stretch of a route's drawn line between two stops, or a straight line if none fits. */
function between(shapes: Shapes, route: string, a: [number, number], b: [number, number]): [number, number][] {
  const gap = (p: number[], q: number[]) => Math.hypot((p[0] - q[0]) * 0.76, p[1] - q[1]);
  let best: { cost: number; line: [number, number][] } = { cost: 0.004, line: [a, b] };
  for (const f of shapes.features) {
    if (f.properties.route !== route) continue;
    const line = f.geometry.coordinates as [number, number][];
    const close = (p: [number, number]) => line.reduce((k, q, i) => (gap(p, q) < gap(p, line[k]) ? i : k), 0);
    const i = close(a);
    const j = close(b);
    const cost = gap(a, line[i]) + gap(b, line[j]);
    if (cost < best.cost) best = { cost, line: [a, ...(i <= j ? line.slice(i, j + 1) : line.slice(j, i + 1).reverse()), b] };
  }
  return best.line;
}
