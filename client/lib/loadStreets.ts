import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import type { Data } from "./data";
import { type Box, Streets, type Tile, tilesIn, unpack } from "./streets";

const RETRY_AFTER = 30_000;

/** Loads street tiles as places come up, and keeps them for the visit. */
export function useStreets(data: Data | null) {
  const [tiles, setTiles] = useState<Map<string, Tile>>(new Map());
  const [failed, setFailed] = useState<Map<string, number>>(new Map());
  const asked = useRef(new Set<string>());
  const known = useMemo(() => new Set(data?.streets.tiles), [data]);
  const load = useCallback((boxes: Box[]) => {
    if (!data) return;
    const names = [...new Set(boxes.flatMap(tilesIn))].filter((name) => !asked.current.has(name));
    if (!names.length) return;
    for (const name of names) asked.current.add(name);
    void Promise.all(names.map(async (name): Promise<[string, Tile | null]> => {
      // No file means no streets there, like the middle of the river.
      if (!known.has(name)) return [name, []];
      try {
        const res = await fetch(data.tileUrl(name), { signal: AbortSignal.timeout(6000) });
        if (!res.ok) throw new Error(`${name} returned ${res.status}`);
        return [name, unpack(name, new Uint8Array(await res.arrayBuffer()))];
      } catch {
        return [name, null];
      }
    })).then((loaded) => {
      const lost = loaded.filter(([, tile]) => !tile).map(([name]) => name);
      setTiles((old) => new Map([...old, ...loaded.filter((entry): entry is [string, Tile] => Boolean(entry[1]))]));
      setFailed((old) => new Map([...[...old].filter(([name]) => !names.includes(name)), ...lost.map((name): [string, number] => [name, Date.now()])]));
      // Let a later request try these again.
      if (lost.length) setTimeout(() => lost.forEach((name) => asked.current.delete(name)), RETRY_AFTER);
    });
  }, [data, known]);
  const streets = useMemo(() => new Streets(tiles), [tiles]);
  /** True once every street in these boxes has loaded, or couldn't. */
  const settled = useCallback((boxes: Box[]) => boxes.every((box) => tilesIn(box).every((name) => tiles.has(name) || failed.has(name))), [tiles, failed]);
  return { streets, load, settled };
}
