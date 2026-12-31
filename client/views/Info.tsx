import { MODE_LABEL } from "@config/network";
import { AlertCard, Notice, PageHead } from "../components/parts";
import { useApp } from "../lib/store";

export function Alerts() {
  const { alerts, alertsFailed } = useApp();
  return (
    <>
      <PageHead title="Service alerts" />
      {alerts?.failed.length ? <Notice>Couldn't load alerts for {alerts.failed.map((m) => MODE_LABEL[m]).join(", ")}.</Notice> : null}
      {!alerts ? <p class="muted">{alertsFailed ? "Alerts aren't loading right now. Trying again shortly." : "Loading alerts…"}</p> : null}
      {[...(alerts?.alerts ?? [])].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).map((a) => <AlertCard key={a.id} alert={a} />)}
      {alerts && !alerts.alerts.length && !alerts.failed.length ? <div class="empty"><strong>No alerts right now</strong></div> : null}
    </>
  );
}

export function About() {
  const { net, info } = useApp();
  const through = (d?: string) => d && new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  return (
    <>
      <PageHead title="About JC Transit" />
      <div class="prose">
        <p>JC Transit puts the ways between Jersey City and New York on one map: PATH, NY Waterway ferries, Hudson-Bergen Light Rail, the NJ Transit buses to Port Authority, and the busiest local buses that connect to PATH and the ferries. It also shows when Citi Bike gets you to or from PATH quicker than walking.</p>
        <p>It's an unofficial app. It isn't run by or connected to PATH, the Port Authority, NJ Transit, NY Waterway or Citi Bike. Check with them before a trip you can't miss.</p>
        <h2>What's live</h2>
        <ul>
          <li><strong>PATH:</strong> live countdowns from the Port Authority. PATH doesn't publish where trains are, so the trains on the map are estimated from those countdowns.</li>
          <li><strong>Ferries:</strong> live boat positions and predicted times from NY Waterway.</li>
          <li><strong>Citi Bike:</strong> bikes and open docks in Jersey City and Hoboken, updated about once a minute. Ride times are estimates.</li>
          <li><strong>Light rail and buses:</strong> scheduled times only.</li>
        </ul>
        <p>A green time with a dot is live. A black time is from the schedule.</p>
        <h2>How Citi Bike fits in</h2>
        <p>You take a bike from one dock and park it at any other with an open spot. When that beats walking to PATH, the home screen shows which docks to use, how long the whole way takes and which train you'd catch.</p>
        <p>The trip planner can also start or end a trip with a bike ride, on the New Jersey side and for trips leaving now. You unlock and pay for bikes in the Citi Bike app.</p>
        <h2>Schedules</h2>
        {net ? <ul>{(["path", "ferry", "rail", "bus"] as const).map((m) => <li key={m}>{MODE_LABEL[m]} schedule runs through {through(net.feeds[m].through)}</li>)}</ul> : null}
        {info ? <p>We check for new schedules every day. These were last checked {through(info.built.slice(0, 10))}.</p> : null}
        <h2>Privacy</h2>
        <p>There are no accounts, ads or trackers. Your device's location stays on your device. Saved stops, a place you pick and your map choices are kept in this browser only.</p>
        <p>When you search for an address, the words you type go through our server to <a href="https://photon.komoot.io" target="_blank" rel="noreferrer">Photon</a>, a search service built on OpenStreetMap. Walking and biking routes are worked out in your browser, on streets from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>. Map tiles load from <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a>, which sees your IP address like any website.</p>
      </div>
    </>
  );
}
