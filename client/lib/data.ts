import { type DataInfo, DATA_FORMAT } from "@config/data";
import builtIn from "../data/info.json";
import docksUrl from "../data/docks.json?url";
import shapesUrl from "../data/shapes.json?url";
import streetsBuiltIn from "../data/streets.json";
import transitUrl from "../data/transit.json?url";
import type { DockRow } from "./bikes";
import type { RawNet } from "./net";

export type StreetIndex = { version: string; tiles: string[] };
/** Everything that is refreshed every day, all from the same day. */
export type Data = { info: DataInfo; net: RawNet; docks: DockRow[]; streets: StreetIndex; shapesUrl: string; tileUrl: (tile: string) => string };

export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  return res.json() as Promise<T>;
}

/** The folder with newer data than this copy of the app came with, if there is one. */
async function published(): Promise<DataInfo | null> {
  try {
    const res = await fetch("/api/data/info.json", { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const info = (await res.json()) as DataInfo;
    return info.format === DATA_FORMAT && info.folder && info.built > builtIn.built ? info : null;
  } catch {
    return null;
  }
}

async function readAll(info: DataInfo, url: (name: "transit" | "docks" | "shapes") => string, streets: Promise<StreetIndex>): Promise<Data> {
  const [net, docks, index] = await Promise.all([getJson<RawNet>(url("transit")), getJson<DockRow[]>(url("docks")), streets]);
  // Streets that match the app's own copy come from there, which is faster.
  const own = index.version === streetsBuiltIn.version;
  return {
    info, net, docks, streets: index, shapesUrl: url("shapes"),
    tileUrl: (tile) => (own ? `/streets/${tile}.bin?v=${index.version}` : `/api/data/streets-${index.version}/${tile}.bin`),
  };
}

const OWN = { transit: transitUrl, docks: docksUrl, shapes: shapesUrl };

/** Today's published data, or the copy the app was built with. Nothing if `than` is still the newest. */
export async function loadData(than?: string): Promise<Data | null> {
  const info = await published();
  if (than && (!info || info.built <= than)) return null;
  if (info) {
    try {
      const folder = `/api/data/${info.folder}`;
      return await readAll(info, (name) => `${folder}/${name}.json`, getJson<StreetIndex>(`${folder}/streets.json`));
    } catch (error) {
      if (than) throw error;
    }
  }
  return readAll(builtIn as DataInfo, (name) => OWN[name], Promise.resolve(streetsBuiltIn));
}
