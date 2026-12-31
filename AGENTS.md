# JC Transit

Cloudflare Worker plus a Preact app. No keys, no database.

## Commands
- `npm run dev`: builds the client, then serves at http://localhost:8787. Restart it after a client build, or it serves an old file list and the page stays blank.
- `npm run check`: lint, tests, types, build. Run before pushing.
- `npm run data:build`: rebuilds the schedules from the agencies' downloads. `GTFS_DIR=<dir>` reads unzipped feeds instead.

## Layout
- `config/network.ts`: which routes the app covers, map area, river line. `config/live.ts`: API types.
- `src/`: Worker. Serves `/api/live`, `/api/alerts`, `/api/bikes` and `/api/places`. Everything else is a static file.
- `npm run streets:build` (`scripts/build-streets.mjs`, `scripts/streets.mjs`): writes the street tiles in `client/public/streets`.
- `scripts/build-data.mjs`: writes `client/data/*.json`. Don't edit those by hand.
- `client/lib/engine.ts`: merges live data into the schedule. `planner.ts`: trips. `trains.ts`: PATH positions. `streets.ts`: walking and biking routes.
- `test/fixtures/`: real recorded feed replies.

## Things to know
- Departures and trips are computed in the browser, which keeps the Worker nearly free to run.
- PATH publishes countdowns, not positions. Trains on the map are estimates and must stay labeled that way.
- Only show a time as live when a live feed says so. If a feed fails, say so and show the schedule.
- The ferry company renumbers trips when it republishes. `matchFerries` handles that.
- NJ Transit live data needs an approved developer account, so rail and bus are schedule only.
- Local buses and light rail never cross the river. Toward New York, the home list shows them only when they reach a PATH station or ferry dock without backtracking (`connectionAfter`, `headsToNewYork`).
- The planner adds a bike ride at the New Jersey end of a trip when it beats walking (`bikeRide`). Only for trips leaving now, because it needs live dock counts.
- Walk and ride minutes come from routes along OpenStreetMap streets, worked out in the browser so nobody's location leaves it. If the streets don't load or don't connect, `ROUGH` guesses from the straight line and the map draws one.
- A location set by hand is `pinned`: it survives reloads and wins over GPS until the rider taps "Use my location". Until a rider shares or sets one, the app starts at `DEFAULT_PLACE`.
- Citi Bike dock names and places are in `client/data/docks.json`, rebuilt with the schedules. The Worker reads only the live counts, because the full dock list takes too long to parse on the free plan.
- `.github/workflows/schedules.yml` refreshes schedules and docks every day, and streets every month. It publishes to the `data` branch, which the Worker serves at `/api/data`, so no merge or deploy is needed. Never merge or delete that branch.
- The app uses published data when it's newer than the copy in `client/data` and `DATA_FORMAT` matches. Raise `DATA_FORMAT` when the files change shape.
- One agency failing keeps its last good schedule. Problems go in one GitHub issue, "Data needs attention", that opens and closes itself. When a route is meant to end, add it to `ENDED_ROUTES`.
- `/api/health` answers 503 with the reasons when schedules are over 3 days old, one has ended, or a live feed is down or frozen. Point the uptime monitor at it.

## Rules
- Never merge or delete without the owner's OK. Squash-merge only.
- Real copy only. No fares: they change and we have no feed for them.
