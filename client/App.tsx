import { LAYER_LABEL, type Layer } from "@config/network";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentType } from "preact";
import { Link, Route, Switch, useLocation } from "wouter";
import { LocationMenu, SpotPicker } from "./components/LocationMenu";
import { BikeIcon, Icon, ModeIcon } from "./components/Icons";
import { Notice } from "./components/parts";
import { StoreProvider, useApp } from "./lib/store";
import { mountMapPanel } from "./shell/map-panel/map-panel.mjs";
import { Home } from "./views/Home";
import { About, Alerts } from "./views/Info";
import { NotFound } from "./views/NotFound";
import { Plan } from "./views/Plan";
import { RouteView } from "./views/RouteView";
import { StopView } from "./views/StopView";

const LAYERS: Layer[] = ["path", "ferry", "rail", "bus", "bike"];

function Layers({ onClose }: { onClose: () => void }) {
  const { hidden, toggleLayer } = useApp();
  return (
    <div class="layers">
      <div class="section-head"><h2>Show</h2><button type="button" class="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button></div>
      {LAYERS.map((m) => (
        <label key={m} class="layers__row">
          {m === "bike" ? <BikeIcon /> : <ModeIcon mode={m} />}<span>{LAYER_LABEL[m]}</span>
          <input type="checkbox" role="switch" checked={!hidden.includes(m)} onChange={() => toggleLayer(m)} />
        </label>
      ))}
    </div>
  );
}

function Shell() {
  const { net, netFailed, loadNet, live, liveFailed, liveLoading, refresh, locate, menu, setMenu, picking, setPicking } = useApp();
  const shell = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const panel = useRef<ReturnType<typeof mountMapPanel> | null>(null);
  const [path, go] = useLocation();
  // The list shows first; the map (a much bigger download) follows.
  const [MapView, setMapView] = useState<ComponentType | null>(null);
  const [mapFailed, setMapFailed] = useState(false);

  useEffect(() => {
    import("./shell/MapView").then((m) => setMapView(() => m.default), () => setMapFailed(true));
    panel.current = mountMapPanel(shell.current!, { initialSnap: "half", sidebarAt: 900 });
    return () => panel.current?.destroy();
  }, []);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    setMenu(null);
    setPicking(null);
    body.current?.scrollTo(0, 0);
    panel.current?.setSnap("half");
  }, [path]);

  useEffect(() => {
    if (!menu && !picking) return;
    body.current?.scrollTo(0, 0);
    panel.current?.setSnap("half");
  }, [menu, Boolean(picking)]);

  const partial = live && (!live.data.path || !live.data.ferry)
    ? [!live.data.path && "PATH", !live.data.ferry && "ferry"].filter(Boolean).join(" and ") : "";

  return (
    <div class="shell" data-map-panel ref={shell}>
      <main class="map-area" data-map>
        {MapView ? <MapView /> : <p class="map__failed">{mapFailed ? "The map couldn't load. Times still work." : ""}</p>}
      </main>
      <section class="panel" data-panel aria-label="Departures">
        <header class="chrome" data-panel-header>
          <button type="button" class="chrome__handle" data-panel-handle aria-label="Change panel height"><span /></button>
          <div class="chrome__brand">
            <Link href="/" class="wordmark" aria-label="JC Transit home">JC TRANSIT</Link>
            <span class={`live-pill ${live ? "is-on" : ""}`}>{live ? "Live" : liveLoading ? "Connecting" : "Schedule"}</span>
            <button type="button" class="chrome__refresh" aria-label="Refresh times" onClick={() => void refresh()}><Icon name="refresh" size={20} /></button>
          </div>
          <div class="chrome__tools">
            <button type="button" class="search" onClick={() => { panel.current?.setSnap("full"); go("/plan"); }}><Icon name="search" />Where to?</button>
            <button type="button" class="chrome__button" aria-label="Location options" aria-expanded={menu === "location"} aria-busy={locate === "finding"} onClick={() => { setPicking(null); setMenu(menu === "location" ? null : "location"); }}><Icon name="locate" /></button>
            <button type="button" class="chrome__button" aria-label="Choose services" aria-expanded={menu === "layers"} onClick={() => { setPicking(null); setMenu(menu === "layers" ? null : "layers"); }}><Icon name="layers" /></button>
          </div>
        </header>
        <div class="body" data-panel-body id="panel-body" ref={body}>
          {menu === "layers" ? <Layers onClose={() => setMenu(null)} /> : null}
          {menu === "location" ? <LocationMenu /> : null}
          {liveFailed ? <Notice action={<button type="button" class="link" onClick={() => void refresh()}>Try again</button>}>Live times aren't loading. Showing the schedule.</Notice> : null}
          {partial ? <Notice>Live {partial} times are down right now. Showing the schedule.</Notice> : null}
          {netFailed ? (
            <div class="empty"><strong>Schedules didn't load</strong><p>Check your connection and try again.</p><button type="button" class="button" onClick={loadNet}>Try again</button></div>
          ) : !net ? (
            <div aria-busy="true" aria-label="Loading departures">{[0, 1, 2].map((i) => <div key={i} class="card skeleton" />)}</div>
          ) : picking ? <SpotPicker spot={picking} /> : (
            <Switch>
              <Route path="/" component={Home} />
              <Route path="/stop/:id">{(p) => <StopView key={p.id} id={p.id} />}</Route>
              <Route path="/route/:id">{(p) => <RouteView key={p.id} id={p.id} />}</Route>
              <Route path="/plan" component={Plan} />
              <Route path="/alerts" component={Alerts} />
              <Route path="/about" component={About} />
              <Route component={NotFound} />
            </Switch>
          )}
        </div>
      </section>
    </div>
  );
}

export function App() {
  return <StoreProvider><Shell /></StoreProvider>;
}
