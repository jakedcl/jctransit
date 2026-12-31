import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";

const COLOR = {
  land: "#ffffff", water: "#bcd5f0", shore: "#8fb0dc", park: "#d9eed9", street: "#e9edf4", major: "#dde4ef",
  edge: "#c9d4e3", name: "#4a6085", city: "#14284b", halo: "#ffffff",
};
const TILES = "openmaptiles";
const classIs = (...c: string[]): ExpressionSpecification => ["match", ["get", "class"], c, true, false];
const width = (a: number, b: number, c: number): ExpressionSpecification =>
  ["interpolate", ["exponential", 1.4], ["zoom"], 10, a, 13, b, 17, c];
const road = (id: string, filter: FilterSpecification, color: string, w: ExpressionSpecification, minzoom = 0): LayerSpecification => ({
  id, type: "line", source: TILES, "source-layer": "transportation", minzoom, filter,
  layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": w },
});
const motorway: FilterSpecification = ["all", classIs("motorway"), ["!=", ["get", "brunnel"], "tunnel"]];
const name: ExpressionSpecification = ["coalesce", ["get", "name:en"], ["get", "name"]];

export const mapStyle: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: { [TILES]: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
  layers: [
    { id: "land", type: "background", paint: { "background-color": COLOR.land } },
    { id: "park", type: "fill", source: TILES, "source-layer": "park", paint: { "fill-color": COLOR.park } },
    { id: "green", type: "fill", source: TILES, "source-layer": "landcover", filter: classIs("grass", "wood"), paint: { "fill-color": COLOR.park } },
    road("street", classIs("minor", "service"), COLOR.street, width(0.3, 1, 9), 11.5),
    road("street-major", classIs("primary", "secondary", "tertiary", "trunk"), COLOR.major, width(0.7, 2, 13)),
    {
      id: "water", type: "fill", source: TILES, "source-layer": "water",
      filter: ["all", ["!=", ["get", "brunnel"], "tunnel"], ["!", classIs("swimming_pool")]], paint: { "fill-color": COLOR.water },
    },
    { id: "shore", type: "line", source: TILES, "source-layer": "water", filter: classIs("ocean", "river"), paint: { "line-color": COLOR.shore, "line-width": 0.7 } },
    road("highway-edge", motorway, COLOR.edge, width(1.6, 3.6, 17)),
    road("highway", motorway, COLOR.land, width(0.8, 2.2, 14)),
    {
      id: "street-name", type: "symbol", source: TILES, "source-layer": "transportation_name", minzoom: 14,
      filter: classIs("primary", "secondary", "tertiary", "minor", "trunk"),
      layout: { "symbol-placement": "line", "text-field": name, "text-font": ["Noto Sans Regular"], "text-size": ["interpolate", ["linear"], ["zoom"], 14, 10, 17, 13] },
      paint: { "text-color": COLOR.name, "text-halo-color": COLOR.halo, "text-halo-width": 1.3 },
    },
  ],
};

/** Drawn above vehicles and stop markers so neighborhood names stay readable. */
export const placeLabelLayers: LayerSpecification[] = [
  {
    id: "area-name", type: "symbol", source: TILES, "source-layer": "place", minzoom: 12.8,
    filter: classIs("suburb", "neighbourhood", "quarter"),
    layout: {
      "text-field": name, "text-font": ["Noto Sans Regular"], "text-size": 11.5, "text-max-width": 7, "text-padding": 12,
      "text-variable-anchor": ["center", "top", "bottom", "left", "right"], "text-radial-offset": 0.25, "text-justify": "auto",
    },
    paint: { "text-color": COLOR.name, "text-halo-color": COLOR.halo, "text-halo-width": 1.5 },
  },
  {
    id: "city-name", type: "symbol", source: TILES, "source-layer": "place", maxzoom: 14.5, filter: classIs("city", "town"),
    layout: {
      "text-field": name, "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 10, 11, 14, 17],
      "text-letter-spacing": 0.04, "text-max-width": 8, "text-padding": 14,
      "text-variable-anchor": ["center", "top", "bottom", "left", "right"], "text-radial-offset": 0.3, "text-justify": "auto",
    },
    paint: { "text-color": COLOR.city, "text-halo-color": COLOR.halo, "text-halo-width": 1.6 },
  },
];
