# JC Transit

Live Jersey City <-> New York transit on one map: PATH, NY Waterway ferries, Hudson-Bergen Light Rail, the NJ Transit buses that cross the Hudson, and the busiest local buses that feed PATH. https://jc.simbus.app (also https://jctransit.dcldev.com)

| Service | Times | On the map |
| --- | --- | --- |
| PATH | Live station signs, then schedule | Trains, estimated from the signs |
| Ferry | Live boat predictions, then schedule | Boats, live |
| Light rail | Schedule | Stops |
| Citi Bike | Live bikes and open docks, also in trip plans | Docks in Jersey City and Hoboken |
| Bus 1, 10, 80, 81, 87, 119, 123, 125, 126 | Schedule | Stops |

NJ Transit only shares live positions with approved developer accounts, so light rail and buses are labeled as scheduled.

## Run it

```sh
npm ci
npm run dev      # http://localhost:8787, no keys needed
npm run check    # lint, tests, types and build
```

Schedules refresh themselves every day (see AGENTS.md). `npm run data:build` updates the backup copy inside the app. `npm run deploy` publishes to Cloudflare.
