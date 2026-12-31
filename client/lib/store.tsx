import type { AlertsData, BikeData, LiveData } from "@config/live";
import { AREA, DEFAULT_PLACE, type Layer, type Side, sideOf } from "@config/network";
import { createContext } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { readDocks } from "./bikes";
import { type Data, getJson, loadData } from "./data";
import { indexLive, type LiveIndex } from "./engine";
import type { Point } from "./geo";
import { useStreets } from "./loadStreets";
import { buildNet, type Net } from "./net";
import { streetsNeeded } from "./planner";

/** Pinned means the rider set it as their location, so it stays until they change it. */
export type Place = Point & { label: string; kind: "gps" | "picked" | "default"; pinned?: boolean };
/** Holds only a spot the rider set. A trip's starting point lasts for the visit. */
const SPOT_KEY = "jct:spot";
export const PICKED_SPOT = "your picked spot";
export const inArea = ({ lat, lon }: Point) => lat >= AREA.south && lat <= AREA.north && lon >= AREA.west && lon <= AREA.east;
const LIVE_EVERY = 15_000;
const ALERTS_EVERY = 90_000;
const BIKES_EVERY = 60_000;
const DATA_EVERY = 3 * 3_600_000;
/** A dock can empty in minutes, so older counts aren't shown. */
const BIKES_TOO_OLD = 5 * 60_000;
/** Older live data than this is worse than the schedule. */
const LIVE_TOO_OLD = 90_000;

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows can refuse storage. The app works without it.
  }
}

/** Fetches now and on a timer, but only while the page is visible. */
function usePolled<T>(url: string, every: number) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const last = useRef(0);
  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    last.current = Date.now();
    try {
      setData(await getJson<T>(url));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
    }
  }, [url]);
  useEffect(() => {
    const tick = () => {
      if (!document.hidden && Date.now() - last.current >= every) void load();
    };
    tick();
    const timer = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [every, load]);
  return { data, failed, load };
}

function useNow(every: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

export type LocateState = "idle" | "finding" | "denied" | "far";

function useStore() {
  const [data, setData] = useState<Data | null>(null);
  const [netFailed, setNetFailed] = useState(false);
  const loadNet = useCallback(() => {
    setNetFailed(false);
    loadData().then(setData, () => setNetFailed(true));
  }, []);
  useEffect(loadNet, [loadNet]);
  const net = useMemo<Net | null>(() => (data ? buildNet(data.net) : null), [data]);

  const now = useNow(5000);
  // An app left open for days still needs new schedules.
  const looked = useRef(Date.now());
  useEffect(() => {
    if (!data || document.hidden || now - looked.current < DATA_EVERY) return;
    looked.current = now;
    loadData(data.info.built).then((newer) => newer && setData(newer), () => {});
  }, [data, now]);
  const live = usePolled<LiveData>("/api/live", LIVE_EVERY);
  const alerts = usePolled<AlertsData>("/api/alerts", ALERTS_EVERY);
  const counts = usePolled<BikeData>("/api/bikes", BIKES_EVERY);
  const freshCounts = counts.data && now - counts.data.at < BIKES_TOO_OLD ? counts.data : null;
  const bikes = useMemo(() => (data && freshCounts ? readDocks(data.docks, freshCounts) : null), [data, freshCounts]);
  const fresh = live.data && now - live.data.at < LIVE_TOO_OLD ? live.data : null;
  const index = useMemo<LiveIndex | null>(() => (net && fresh ? indexLive(net, fresh) : null), [net, fresh]);

  const [place, setPlaceState] = useState<Place>(() => read(SPOT_KEY, { ...DEFAULT_PLACE, kind: "default" as const }));
  const [locate, setLocate] = useState<LocateState>("idle");
  const [direction, setDirection] = useState<Side | null>(null);
  const setPlace = useCallback((p: Place) => {
    setPlaceState(p);
    setDirection(null);
    // The device's position is never stored.
    if (p.pinned) write(SPOT_KEY, p);
  }, []);
  const findMe = useCallback((quiet = false) => {
    if (!navigator.geolocation) return setLocate(quiet ? "idle" : "denied");
    setLocate("finding");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const { latitude: lat, longitude: lon } = coords;
        if (!inArea({ lat, lon })) return setLocate(quiet ? "idle" : "far");
        setLocate("idle");
        // Asking for the device's position replaces a spot set by hand.
        if (!quiet) write(SPOT_KEY, null);
        setPlace({ lat, lon, label: "your location", kind: "gps" });
      },
      () => setLocate(quiet ? "idle" : "denied"),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  }, [setPlace]);
  useEffect(() => {
    if (read<Place | null>(SPOT_KEY, null)) return;
    // Ask only after a tap. If the rider already said yes, use it right away.
    navigator.permissions?.query({ name: "geolocation" }).then((p) => p.state === "granted" && findMe(true), () => {});
  }, [findMe]);

  const [menu, setMenu] = useState<"layers" | "location" | null>(null);
  /** The spot under the pin while the rider picks a location on the map. */
  const [picking, setPicking] = useState<Place | null>(null);

  const [saved, setSaved] = useState<string[]>(() => read("jct:saved", []));
  const toggleSaved = useCallback((id: string) => {
    setSaved((old) => {
      const next = old.includes(id) ? old.filter((s) => s !== id) : [...old, id];
      write("jct:saved", next);
      return next;
    });
  }, []);
  const [hidden, setHidden] = useState<Layer[]>(() => read("jct:hidden", []));
  const toggleLayer = useCallback((mode: Layer) => {
    setHidden((old) => {
      const next = old.includes(mode) ? old.filter((m) => m !== mode) : [...old, mode];
      write("jct:hidden", next);
      return next;
    });
  }, []);

  const { streets, load: loadStreets, settled } = useStreets(data);
  const biking = !hidden.includes("bike");
  useEffect(() => {
    if (net) loadStreets(streetsNeeded(net, place, biking));
  }, [net, place, biking, loadStreets]);

  const side = sideOf(place.lat, place.lon);
  return {
    net, info: data?.info ?? null, shapesUrl: data?.shapesUrl ?? null, netFailed, loadNet, now, live: index, liveFailed: live.failed && !fresh, liveLoading: !live.data && !live.failed,
    refresh: live.load, alerts: alerts.data, alertsFailed: alerts.failed, place, setPlace, locate, findMe, side,
    direction: direction ?? (side === "nj" ? "ny" : "nj") as Side, setDirection, saved, toggleSaved, hidden, toggleLayer,
    bikes, streets, loadStreets, settled, menu, setMenu, picking, setPicking,
    bikesAt: freshCounts?.at ?? null, bikesFailed: !freshCounts && (counts.failed || Boolean(counts.data)),
  };
}

export type Store = ReturnType<typeof useStore>;
const Context = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: preact.ComponentChildren }) {
  return <Context.Provider value={useStore()}>{children}</Context.Provider>;
}
export function useApp(): Store {
  const store = useContext(Context);
  if (!store) throw new Error("useApp needs StoreProvider");
  return store;
}
