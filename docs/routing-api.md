# Routing API v1

Contract id: `routing.v1`.

This is the promise for Drive mode, on-demand offer cards, the Admin route board and replay, and customer ETAs. App screens are not changed by the routing PR. A client may depend on every field named here. Adding a field is allowed. Removing or renaming a field, or changing a unit, is `routing.v2`.

### Additions

- `reoptimize-driver-route` (Drive mode live reorder). Existing `routing.v1` fields stay. A signed-in driver may call it for their own `driver_id`.
- `learn-eta-corrections` (service time and drive factor by stop kind, ZIP, and time of day).
- `dispatch-driver-day` (assign one service date across drivers).
- `record-stop-event` (one write path for arrival and departure).
- `rank-route-insertion` (on-demand offer ranking by added minutes, on-time risk, and route efficiency). The flag stays off.
- `replay-route-day` loads a `service_date` when `stops` is omitted, and returns a daily report beside the OC fixture.
- Replay `onTimePct` uses only stops that had a window. `untimedStops` counts the rest. A null `onTimePct` means no stop had a window.
- `reoptimize-driver-route` loads the pickup window stored on `orders.scheduled_for`. A day ends with a `depot_unload` at WashHQ. Finished stops stay in completion order.
- `route-sustainability` stores per-route miles saved and CO2 versus separate laundry and store trips. Customer miles and CO2 stay `coming_soon` while `depots.washhq.is_placeholder` is true.
- Mapbox Matrix calls are cached, capped, and fall back when `MAPBOX_SERVER_TOKEN` is missing, Mapbox fails, the request call cap is reached, or the monthly element cap is reached.
- `quote-pickup-eta` (pre-checkout coverage, scheduled windows, and a live pickup ETA). Customer minutes are Mapbox only.
- `scan-ops-alerts` detects late stops, a stuck driver, failed payments, and refund mismatches, and writes them to the admin Reports feed. Automatic scanning stays off.
- `replay-route-day` accepts fixture `newport-dec-31` for the one-time Newport Beach pickup on Thursday, December 31. Laundry from that day returns Monday, January 4. Fixture numbers are not hosted bookings.
- `schedule-washhq-intake` plans laundry against WashHQ intake (default 80 bags) and next-driving-day turnaround. A Friday pickup returns Monday. Driver plans add `dueBackOrder`.
- `simulate-capacity` sizes drivers and hours from order volume by ZIP and hour. Fixture volume is labeled fixture. A hosted date with no orders is a gap. The function writes nothing and creates no offer.
- `plan-coroute` batches same-day retail store pickups with laundry pickups, returns, and WashHQ hub runs. Store open/close hours, pack-ready lead time (default 30 minutes), and the 5 PM evening cutoff are hard constraints. `app_settings.routing_coroute.enabled` defaults off. The fixture benchmark still answers while the switch is off.
- `recover-route-disruptions` re-dispatches remaining stops and refreshes ETAs when a driver goes offline, runs more than 15 minutes late, a store cancels, or a customer reschedules. Completed stops stay put. The recovery switch stays off. Creates no offer.
- `score-unit-economics` scores per-order margin, California Prop 22 engaged time and miles, and Orange County driver shift schedules from route outputs. Analytics only. The switch stays off. Creates no offer.
- `routing-preflight` checks that routing still plans when Mapbox is slow, rate-limited, or unavailable. The live timeout and circuit stay off until `ROUTING_MAPBOX_FALLBACK` is `1` or `true`.
- `quote-density-window` quotes Orange County ZIP supply and demand across 15–30 minute windows, recommends green windows where a real driver is already routed nearby, and may attach a discount bounded by Prop 22 contribution margin. Surge windows get no discount. `app_settings.routing_density.enabled` and `ROUTING_DENSITY` both default off. A missing settings row is off. The fixture benchmark still answers while the switch is off. Creates no offer.
- `compare-solver-replay` plans candidate solver configs on OC demand days and diffs on-time %, miles/order, Prop 22 net margin, and CO₂ saved. Shadow mode. Writes nothing. `routing_solver_replay.enabled` defaults off. CI fails when the production optimize solver misses a recorded gate.
- `watch-dispatch` detects stuck dispatches, silent driver GPS dropouts, and orphaned or stale payment holds. Structured alerts. Recovery stays off until `routing_dispatch_watchdog.enabled` and `auto_recover` are true. Hold recovery calls the existing `settle-job-holds` ops path. Stripe webhook handlers are not changed. Creates no offer.
- `record-carbon-telemetry` stores co-routed multi-stop miles versus solo-trip miles per order, then rolls those meters up per customer and platform-wide. `app_settings.routing_carbon_telemetry.enabled` defaults off. Customer reads are `carbon_home()`, `carbon_for_user()`, `carbon_for_order()`, and `carbon_network()`. Those RPCs return null miles and CO2 while the switch is off or `depots.washhq.is_placeholder` is true.
- `plan-capacity-route` upgrades co-routing with trunk volume and weight, per-store prep windows, fragile/perishable time-in-car ceilings, multi-store split carts, last-30-minute head-home matching, and idle-driver positioning across the 21 OC pilot ZIPs. `app_settings.routing_capacity.enabled` defaults off. The fixture benchmark still answers while the switch is off.
- Hub lookup reads every `depots` row with coordinates. `routing_multi_hub.enabled` defaults off, so routing still uses the Irvine 92614 `washhq` placeholder. A second OC WashHQ is another `depots` row plus that switch.
- `model-washhq-throughput` models WashHQ intake queue depth and wash/dry/fold turnaround, paces laundry pickups, and returns scheduled 8 AM–6 PM or on-demand 8 AM–8 PM return windows. A Friday intake still returns Monday. `routing_washhq_throughput.enabled` defaults off. The fixture benchmark still answers while the switch is off.

TypeScript types: `packages/routing/src/api.ts`, exported from `@rapidual/routing`.

Every routing function is `POST`. Most callers send a signed-in admin JWT. A missing or non-admin session returns `401` `{ "error": "admin only" }`. `reoptimize-driver-route` and `record-stop-event` also accept a signed-in driver when `driver_id` is their own id. `quote-pickup-eta` accepts a signed-in customer for their own `address_id`. Any other method returns `405`.

Secret names only: `MAPBOX_SERVER_TOKEN`. When it is unset, travel times use the fallback (haversine miles × 1.3 at 18 mph) and `plan.matrixSource` is `fallback`. The same fallback is used when Mapbox fails, a request has already made 25 Matrix calls, or the month has claimed 100,000 Matrix elements. Repeated coordinate lists reuse a cached matrix for 6 hours. The cache key is coordinates. The token is not stored or logged.

The live timeout, HTTP 429 handling, and in-request circuit are behind `ROUTING_MAPBOX_FALLBACK`. The value is off unless it is `1` or `true`. While that switch is off, Matrix calls keep the previous path. While it is on, a Mapbox call slower than 2500 ms, a 429, or two consecutive failures uses the fallback matrix for the rest of that request. Customer pickup minutes stay null unless Mapbox returned them.

## Units

- `etaMin`, `waitMin`, `lateMin`, `windowStartMin`, `windowEndMin`, shift bounds: minutes from midnight, America/Los_Angeles.
- `legMeters`, `distanceMeters`, `addedMeters`: meters.
- `legSeconds`, `durationSeconds`: seconds.
- `serviceDate`: `YYYY-MM-DD`.
- Miles, when a client shows them: `distanceMeters / 1609.344`.

## Stops

Each stop has `id`, `kind`, `lat`, `lng`, `units`.

| kind | order key | meaning |
| --- | --- | --- |
| `laundry_pickup` | `orderId` | Customer pickup. |
| `laundry_return` | `orderId` | Customer return. Starts the day on the van at WashHQ. |
| `retail_store_pickup` | `retailOrderId` or `shopOrderId` | Store pickup. Every pickup for that order comes before its drop. |
| `retail_dropoff` | `retailOrderId` or `shopOrderId` | Customer door. |

`shopOrderId` is `stops.shop_order_id` from migration 0067. `retailOrderId` is `stops.retail_order_id`.

A planned stop adds `seq`, `etaMin`, `waitMin`, `lateMin`, `legMeters`, `legSeconds`, `loadBags`, `loadParcels`. A laundry return also carries `dueBackDate` and `dueBackRank` when the pickup date is known. `kind` may also be `depot_unload` (WashHQ). Those rows have no customer stop id.

`plan.dueBackOrder` lists laundry returns earliest due-back first: `id`, `orderId`, `dueBackDate`, `rank`, `seq`, `overdue`. Rank 1 is due first. `overdue` is true when `dueBackDate` is before the plan's `serviceDate`. The driven sequence still follows windows, capacity, and miles. Due-back order is the return priority the driver plan shows.

## `optimize-driver-route`

Admin route board and Drive mode read this. Customer ETA screens do not call it in v1.

Request:

```json
{
  "driver_id": "uuid",
  "service_date": "2026-12-28",
  "persist": true,
  "stops": [],
  "vehicle": { "bags": 40, "parcels": 16, "shiftStartMin": 480, "shiftEndMin": 1080 }
}
```

`driver_id` and `service_date` are required. If `stops` is omitted or empty, the function loads that driver's stops for the date. If `vehicle` is omitted: 40 bags, 16 parcels, shift 08:00–18:00.

`sequence` ends with a `depot_unload` at WashHQ. That row's `etaMin` is the arrival of the last trip. Miles already included that return leg.

Response `200`:

```json
{
  "contract": "routing.v1",
  "persisted": true,
  "customer_metrics": "coming_soon",
  "plan": {
    "serviceDate": "2026-12-28",
    "sequence": [],
    "distanceMeters": 0,
    "durationSeconds": 0,
    "driveSeconds": 0,
    "serviceSeconds": 0,
    "waitSeconds": 0,
    "lateStops": 0,
    "onTimeStops": 0,
    "feasible": true,
    "violations": [],
    "lateWindows": [],
    "matrixSource": "fallback",
    "peakBags": 0,
    "peakParcels": 0,
    "dueBackOrder": []
  }
}
```

`persist` defaults to true. The plan is written to `route_plans` and `route_plan_stops` (migration 0071). `persisted` is true only when that write succeeded. A second call for the same driver and date replaces the stored plan.

`lateWindows` lists each stop that misses its window: `id`, `lateMin`, `windowEndMin`, and `infeasible`. `infeasible` is true when the stop misses the window even if it is served first from shift start. The admin board can show that list. A late window does not by itself set `feasible` false. Capacity, precedence, and shift end still do.

When stops are loaded from the database, a scheduled laundry pickup takes the window that contains `orders.scheduled_for` in `app_settings.pickup_windows`. No window is invented. A laundry return takes `pickupDate` from the matching `laundry_pickup` stop's `service_date` when that stop exists. Finished stops already on the day stay in `completed_at` order.

On the OC fixture day, `ret-92602` is a laundry return with a fixture window ending at 12:00. Serving it on time is feasible. The planner keeps that return in the morning. Fixture replay of that day is 124.86 miles, 3.15 stops/hour, and 100% on time. Those numbers are fixture results, not hosted stops.

`customer_metrics` is `coming_soon` while WashHQ is the Irvine placeholder, and `ready` only after `depots.washhq.is_placeholder` is false. Customer-facing miles and CO2 stay "coming soon" in the first case. The formula is in `docs/metrics.md`.

Drive mode may show `sequence[].etaMin` for the signed-in driver's own day only after a later read path exists. v1 stores those ETAs for admins (`route_plan_stops`, admin select). It does not add a customer or driver read policy.

## `reoptimize-driver-route`

Drive mode calls this when a stop is added, skipped, late, or completed. The current stop stays the first open stop. A remaining ETA moves only when the remaining order changes or the new arrival differs by 2 minutes or more (`stable_etas` counts ETAs held to the cached plan).

An admin JWT keeps the current path: body `stops`, `vehicle`, and `persist: false` are honored. A signed-in driver may call this only when `driver_id` is their own id. For that caller the function loads `stops` from the database and ignores body `stops`, `vehicle`, and `persist: false`. A driver calling another driver's id returns `401` `{ "error": "admin or own driver only" }`.

When the network is down, the same function runs on the device from `cached_plan` with `offline: true`. That path uses the fallback matrix and does not call Mapbox. The edge function accepts the same body so an admin replay can reproduce the offline result.

Request:

```json
{
  "driver_id": "uuid",
  "service_date": "2026-12-28",
  "trigger": "completed",
  "now_min": 545,
  "current_stop_id": "uuid",
  "origin": { "lat": 33.68, "lng": -117.83 },
  "cached_plan": {},
  "offline": false,
  "persist": true
}
```

`trigger` is `added`, `skipped`, `late`, or `completed`. `now_min` is minutes from midnight, America/Los_Angeles. `skipped` means the stop status is `exception`. `cached_plan` is the last `plan` the caller stored. If `stops` is omitted, or the caller is the driver, the function loads that driver's stops for the date.

A scheduled laundry pickup with no window on the stop takes the window that contains `orders.scheduled_for` in `app_settings.pickup_windows`. A laundry return, store stop, on-demand pickup, or a time outside a stored window stays untimed. No window is invented. A window already on a supplied stop is kept.

Finished stops stay in the answer, ordered by `stops.completed_at`. A missing completion time is not invented. The remaining plan still ends with a `depot_unload` whose `etaMin` is the WashHQ arrival.

Response `200` adds, beside the optimize fields:

```json
{
  "trigger": "completed",
  "kept_current": true,
  "reordered": false,
  "offline": false,
  "stable_etas": 0,
  "remaining_ids": []
}
```

`durationSeconds` on this plan is the remaining work from `now_min`, not the whole morning. `distanceMeters` still includes the completed prefix legs when `cached_plan` is sent. A closed date (`2026-12-25`, `2027-01-01`) returns `feasible: false` and violation `closed date`.

Customer miles and CO2 stay `coming_soon` while WashHQ is the Irvine placeholder. This function does not create offers.

## `rank-route-insertion`

On-demand offer cards call this later. v1 never creates an offer.

Request:

```json
{
  "candidate": { "kind": "laundry_on_demand", "stops": [] },
  "routes": []
}
```

`candidate.kind` is `laundry_on_demand` or `store_order`. Each live route is `{ driverId, plan, stops, vehicle, depot, serviceDate }`. If `routes` is omitted and `service_date` is sent, the function loads that date's assigned stops. ZIP comes from `stops.zip`.

Response `200`:

```json
{
  "contract": "routing.v1",
  "enabled": false,
  "offers": [],
  "reason": "routing_insertion is off",
  "offers_created": false
}
```

While `app_settings.routing_insertion.enabled` is false, `enabled` is false and `offers` is empty. `offers_created` is always false. Turning the flag on is a separate decision. Prop 22 is unresolved, so this contract does not send offers.

When the flag is on, each offer has `driverId`, `addedMinutes`, `addedMeters`, `onTimeRisk` (0 to 1), `routeEfficiency` (0 to 1, higher is better), `rankScore` (lower is better), `feasible`, `reason`, and `sequenceIds`.

`routeEfficiency` is `1 / (1 + addedMiles)`, and 1 when the insertion adds no meters. `rankScore` is `addedMinutes + onTimeRisk * 10 + (1 - routeEfficiency) * 10`. Feasible offers sort first, then lower `rankScore`. Ranking inserts the candidate into the live order and leaves the other stops where they are. A route is infeasible when the new plan breaks a hard constraint, adds more than the minute cap, or misses a promised window the current route meets. Default cap: 10 added minutes (`routing_insertion.max_added_minutes`).

On the Irvine and Huntington Beach fixtures, a fixture pickup in 92612 adds 4 fixture minutes and 0 fixture meters on the Irvine route, and 21.36 fixture minutes on the Huntington Beach route. Those numbers are fixture results, not hosted offers.

Travel times use Mapbox Matrix when `MAPBOX_SERVER_TOKEN` is set, otherwise the fallback. A stored ETA model is applied only when it has at least 8 samples. Completed and current stops stay locked. Ranking never calls `create_offer` and `offers_created` stays false.

## `replay-route-day`

Admin replay reads this.

Request: `{ "fixture": "oc-pilot-day" }`, `{ "fixture": "newport-dec-31" }`, `{ "service_date" }`, or `{ "service_date", "stops", "vehicle" }`. The default with no service date is the golden OC day (21 pilot ZIPs). `{ "fixture": "newport-dec-31" }` plans the one-time Newport Coast pickup on `2026-12-31` from ZIP centroids. If `service_date` is sent and `stops` is omitted or empty, the function loads that day's stops itself. An admin may still send `stops`. The function reads stops and does not write hosted data. `persisted` is always false.

A `service_date` response includes `daily`: the OC fixture report beside the hosted day. Hosted stops are replayed per `assigned_driver_id`. Stops with no driver stay in their own group. `milesSaved` is naive miles minus optimized miles.

Hosted replay loads each stop's real window from data that already stores it. A scheduled laundry pickup uses `orders.scheduled_for` and the window in `app_settings.pickup_windows` that contains that time. A laundry return, store stop, on-demand pickup, or any stop whose order has no matching window stays untimed. This function does not invent a window. Admin-supplied stops keep the windows sent on those stops.

`onTimePct` is on-time stops over stops that had a window. A stop with no window is left out of that percent and counted in `untimedStops`. When no stop had a window, `onTimePct` is null.

The Newport fixture leaves every pickup untimed, so `onTimePct` is null. Booked windows attach later from `orders.scheduled_for`. The function does not invent a 3-hour booking slot. Scheduled hours stay 08:00–18:00. The response adds `newport` with `routeId` `oc-newport-coast`, `returnDate` `2027-01-04`, `plan`, `replay`, `customer_metrics` `coming_soon`, `offers_created` false, and `persisted` false. Local path: `planNewportDec31()` in `packages/routing`, or `pnpm --filter @rapidual/routing replay -- --fixture newport-dec-31`. Hosted `service_date` `2026-12-31` still loads stored stops for that day and does not replace them with the fixture.

Response `200`:

```json
{
  "contract": "routing.v1",
  "serviceDate": "2026-12-28",
  "source": "hosted",
  "fixture": false,
  "persisted": false,
  "milesSaved": 0,
  "optimized": { "distanceMeters": 0, "miles": 0, "stops": 0, "hours": 0, "stopsPerHour": 0, "onTimePct": null, "onTimeStops": 0, "lateStops": 0, "untimedStops": 0 },
  "naive": { "distanceMeters": 0, "miles": 0, "stops": 0, "hours": 0, "stopsPerHour": 0, "onTimePct": null, "onTimeStops": 0, "lateStops": 0, "untimedStops": 0 },
  "daily": {
    "serviceDate": "2026-12-28",
    "source": "daily",
    "persisted": false,
    "hostedStops": 0,
    "hosted": null,
    "drivers": [],
    "gap": "No hosted stops for this service date.",
    "fixtureReport": {
      "serviceDate": "2026-12-28",
      "source": "fixture",
      "fixture": true,
      "milesSaved": 86.26,
      "optimized": { "miles": 124.86, "stops": 28, "hours": 8.895, "stopsPerHour": 3.15, "onTimePct": 100, "lateStops": 0, "untimedStops": 0 },
      "naive": { "miles": 211.12, "stops": 28, "hours": 15.688, "stopsPerHour": 1.78, "onTimePct": 35.7, "lateStops": 18, "untimedStops": 0 }
    }
  }
}
```

`naive` is the same stops in database `seq` order. `stopsPerHour` is `stops / hours`. `onTimePct` is on-time stops over stops that had a window. `untimedStops` is how many stops had no window.

Fixture replay of `oc-pilot-day` (not hosted): optimized 124.86 fixture miles, 28 fixture stops, 8.895 fixture hours, 3.15 fixture stops/hour, 100% fixture on time, 0 fixture late, 86.26 fixture miles saved versus naive fixture order. Naive fixture: 211.12 fixture miles, 15.688 fixture hours, 1.78 fixture stops/hour, 35.7% fixture on time, 18 fixture late. Those numbers are fixture results, not hosted orders.

## `learn-eta-corrections`

Admin reads completed stops that have `arrived_at`, `completed_at`, `stops.zip`, and a planned ETA. ZIP is read from the stop, not from `orders.zip` or `retail_orders.zip`. It learns median service minutes (`completed_at - arrived_at`) and a drive-time factor by stop kind, ZIP, and time of day (`morning` before 11:00, `midday` before 14:00, `afternoon` before 18:00, otherwise `evening`). `optimize-driver-route` applies the stored model only when its sample count is at least 8.

Request: `{ "persist": true, "use_fixture": false }`.

Response `200`:

```json
{
  "contract": "routing.v1",
  "model": { "source": "default", "sampleCount": 0, "cells": [] },
  "report": {
    "source": "default",
    "samples": 0,
    "meanAbsErrorMin": null,
    "medianAbsErrorMin": null,
    "byDay": [],
    "gap": "No hosted completed stop has arrived_at, completed_at, a ZIP, and a planned ETA."
  },
  "hosted_samples": 0,
  "min_samples": 8,
  "learner_ready": false,
  "persisted": false,
  "customer_metrics": "coming_soon"
}
```

`use_fixture: true` is allowed only when hosted samples are empty. The response then says the observations are fixtures. Fixture rows are not written as hosted history. ETA error is absolute minutes between planned ETA and arrival. A null error means there is nothing to measure.

The learner stays on the default clock until `hosted_samples` reaches `min_samples` (default 8). The response reports `hosted_samples`, `min_samples`, and `learner_ready`. `optimize-driver-route` applies a stored model only when its sample count is at least 8.

Historical stops have `completed_at` and no `arrived_at`, so they cannot teach service time until arrival is recorded. This function does not invent those arrivals.

## `dispatch-driver-day`

Admin assigns one service date across driver shifts. Store pickup and drop stay on the same driver. A laundry return is held until wash turnaround: the next driving day, and a Friday pickup returns Monday. Pickup bags cannot exceed WashHQ intake (`routing_dispatch.intake_bags`, default 80). When `routing_washhq_throughput.enabled` is true, that cap is further paced to remaining wash/dry/fold capacity after the intake queue, and a laundry return waits for the modeled due-back date. When `routing_multi_hub.enabled` is true, each stop and driver is assigned to a hub and routes start and end at that hub. Work is balanced by stop count against shift length. Each driver's current stop stays on that driver and stays first. Remaining stops may move. Each driver's stops are then optimized.

The function does not write `stops.assigned_driver_id`. `assignments_written` is false. It does not create offers.

Request:

```json
{
  "service_date": "2026-12-28",
  "drivers": [{ "driverId": "drv-a", "vehicle": { "bags": 40, "parcels": 16, "shiftStartMin": 480, "shiftEndMin": 1080 }, "currentStopId": null }],
  "stops": [],
  "intake_bags": 80,
  "persist": true
}
```

If `stops` is omitted, the function loads pending and enroute stops for the date. A return is held for turnaround only when the stop includes `pickupDate`.

Response `200` includes `assignments` (`driverId`, `stopIds`, `plan`, `stops`, `minutes`, `pickupBags`, `currentStopId`, `keptCurrent`, `shiftStartMin`, `shiftEndMin`), `held` (`stopId`, `reason`), `intakeBags`, `intakeUsed`, `stopSpread`, `minuteSpread`, `feasible`, `persisted`, `assignments_written`, `offers_created`.

If a driver omits `currentStopId`, the function pins that driver's `enroute` stop for the date when one exists.

A closed date returns no assignments. Scheduled shifts stay 08:00–18:00. On-demand hours stay off.

Real service-time learning still needs `stops.arrived_at`. This function does not write arrival times.

## `record-stop-event`

This is the only write path for `stops.arrived_at` and `stops.departed_at`. Drive mode geofence auto-arrive, the manual "I'm here" tap, an offline queue replay, and departure all call this function. A second writer is not part of `routing.v1`.

`arrived_at` and `departed_at` stay nullable. The function never invents a time. `observed_at` must come from the device. A missing or future `observed_at` is refused.

A signed-in driver may write only a stop assigned to them. An admin may write any stop. `driver_id` for a driver must be their own id.

Geofence (`source: "geofence"`) requires `lat` and `lng` within `routing_arrival.geofence_m` (default 75 meters) of the stop. Outside that radius the geofence write is refused with `outside geofence, tap to confirm`. The manual tap (`source: "tap"`) is the fallback and does not require the geofence. A refused geofence does not consume `client_event_id`, so the same id or a later tap can still record the arrival.

Departure uses the same function. A tap is the usual departure write. A geofence departure still needs the device inside the radius.

`client_event_id` makes a write idempotent. A repeat of the same id returns the stored times and does not write again. A later arrive or depart for a stop that already has that time keeps the first time.

Offline queue: send `events` in one POST. The function applies them in `observed_at` order. Each event still needs its own `client_event_id` and `observed_at`. Set `queued: true` on events that waited on the device.

Departure is refused until arrival is recorded.

The tap reports `hosted_samples`: completed stops that have `stops.zip`, `arrived_at`, and `completed_at`. Until that count reaches `min_samples`, the learner stays on the default clock. Once the count is at least 8, learning runs after the response, so "I'm here" does not wait on history. The learner then keeps only stops that also have a planned ETA. `learner_persisted` is false on the tap response because that write has not finished yet.

Request:

```json
{
  "driver_id": "uuid",
  "events": [
    {
      "stop_id": "uuid",
      "kind": "arrive",
      "source": "geofence",
      "client_event_id": "device-evt-1",
      "observed_at": "2026-12-28T17:59:00.000Z",
      "lat": 33.6846,
      "lng": -117.851,
      "queued": false
    }
  ]
}
```

`kind` is `arrive` or `depart`. `source` is `geofence` or `tap`. A single event may be sent as those fields on the body instead of `events`.

Response `200`:

```json
{
  "contract": "routing.v1",
  "results": [{ "stop_id": "uuid", "ok": true, "reason": "arrival recorded", "arrived_at": "2026-12-28T17:59:00.000Z", "departed_at": null, "idempotent": false }],
  "hosted_samples": 0,
  "min_samples": 8,
  "learner_ready": false,
  "learner_persisted": false,
  "geofence_m": 75
}
```

## `route-sustainability`

Admin only. Plans the combined route, the laundry stops alone, and the store stops alone with the same optimizer. Miles and CO2 follow `docs/metrics.md`:

- `miles = distance_m / 1609.344`
- `saved_m = laundry_only_m + retail_only_m - combined_m` (a negative figure is kept)
- `co2_kg = saved_miles * 400 / 1000`

An empty subset is 0 meters and is not routed. A service date with no hosted stops that have coordinates returns a gap and does not store miles. Fixture numbers are labeled `fixture` and are never stored. Hosted admin measurements are stored in `route_sustainability` (migration 0075) unless `persist` is false. `customer_metrics` is `coming_soon` while `depots.washhq.is_placeholder` is true, and `customerMilesSaved` and `customerCo2Kg` stay null in that case. This function does not change app screens.

Request:

```json
{ "service_date": "2026-12-28", "persist": true }
```

`{ "fixture": "oc-pilot-day" }` returns the OC fixture beside no hosted write. When `service_date` is set, the fixture report is returned beside the hosted routes.

The OC fixture day on 2026-12-28 is 124.86 fixture combined miles, 96.8 fixture laundry-only miles, 41.91 fixture retail-only miles, 13.85 fixture miles saved, and 5.54 fixture kg CO2. Those figures use the fallback matrix and are fixture results, not hosted route miles.

## `quote-pickup-eta`

The customer app calls this before checkout. It does not change app screens. It does not create a job, a hold, or a driver offer. `offers_created` is false. `app_settings.routing_quote.enabled` defaults false. The function still answers while that switch is off, so a client can integrate against the contract. On-demand itself stays off.

Request:

```json
{ "address_id": "uuid" }
```

A signed-in customer sends `address_id` for an address they own. An admin may instead send `{ "zip", "lat", "lng" }`. A missing session returns `401` `{ "error": "sign in required" }`.

Coverage is the 21 active `service_area_zips`. On-demand hours are 8 AM to 8 PM America/Los_Angeles, every day except a closed date. Closed dates are `2026-12-25` and `2027-01-01`. Scheduled windows are the same bookable slots as `available_pickup_days`: Monday to Friday, 8 AM to 6 PM, split into the windows stored in `app_settings.pickup_windows`. A ZIP's route weekday still decides which of those days can be booked. Extra pickup days already stored for a route are included. No window is invented.

`onDemand` comes from `on_demand_status` when `address_id` is sent. While the on-demand switch is off, `open` is false and `reason` is `off` unless that customer is a tester. `opens` and `closes` are the ZIP hours.

Response `200`:

```json
{
  "contract": "routing.v1",
  "enabled": false,
  "offers_created": false,
  "zip": "92612",
  "inPilotArea": true,
  "city": "Irvine",
  "closedFor": null,
  "onDemand": {
    "open": false,
    "reason": "off",
    "opensAt": null,
    "closedFor": null,
    "opens": "08:00",
    "closes": "20:00"
  },
  "scheduled": {
    "days": [1, 2, 3, 4, 5],
    "start": "08:00",
    "end": "18:00",
    "windows": []
  },
  "pickupEtaMin": null,
  "pickupEtaSeconds": null,
  "pickupEtaMeters": null,
  "pickupEtaSource": null,
  "pickupEtaReason": "no_driver",
  "pickupEtaBasis": null,
  "matrixSource": "none",
  "cached": false,
  "driversConsidered": 0
}
```

`pickupEtaMin` is present only when `pickupEtaSource` is `mapbox`. It is Mapbox Matrix drive time from the soonest online driver with a GPS fix in the last 90 seconds to the confirmed pin, rounded up to a whole minute. Straight-line distance is used only to choose which drivers enter the Matrix. It is never returned as minutes. The fallback matrix is routing's offline path. When Mapbox is missing, fails, hits the 25-call request cap, or hits the 100,000-element monthly cap, `pickupEtaMin` stays null and `pickupEtaReason` is `no_live_eta`. A client must not invent a minute figure in that case.

`pickupEtaReason` is `mapbox`, `no_driver`, `no_live_eta`, `area`, `closed_date`, `hours`, or `no_pin`. No driver location is returned. `driversConsidered` is a count.

The Matrix call uses the 0076 cache, keyed by coordinates, for 6 hours. The token name is `MAPBOX_SERVER_TOKEN`. The value is not stored or logged.

## `scan-ops-alerts`

Admin only. Detects four kinds of ops problem and writes each one as a row the admin Reports screen can already read through `problem_reports()`. Migration `0078_ops_alerts.sql` applies after 0077. This function does not change app screens. It does not create offers.

Kinds:

| kind | When it is written |
| --- | --- |
| `late_stop` | A scheduled laundry pickup is still open, or finished, after the stored pickup window that contains `orders.scheduled_for`. A laundry return or store stop uses 18:00 Pacific on `service_date`. An on-demand pickup, or a time outside a stored window, stays untimed and is not flagged. |
| `stuck_driver` | A driver has an open stop today and either has sent no location, has been quiet for 6 minutes, or has been at the door for 15 minutes. |
| `failed_payment` | A laundry order is `failed` or `payment_needed`, a tip failed, a laundry charge failed with no later success, an on-demand charge failed, or a store order ended `payment` or `unpaid`. |
| `refund_mismatch` | A laundry or store refund failed, succeeded refunds exceed the order amount, a succeeded laundry charge does not match `orders.amount_cents`, an order is paid while payment still needs attention, or an unacknowledged Stripe amount mismatch is open. |

`ops_alerts.enabled` and `ops_alerts.auto_scan` stay false. An admin POST still runs the scan and writes. Nothing schedules itself.

The existing Reports reader stays `problem_reports(p_resolved, p_limit)`. Ops rows use the same columns. `issue` is `late` for a late stop and `other` for the other kinds. `email_state` is `none`. `customer_phone` is null. `set_report_status` closes an ops row the same way it closes a customer report.

`admin_reports(p_resolved, p_limit)` is the structured read. Each row adds `source` (`customer` or `ops`), `kind`, `shop_order_id`, `stop_id`, and `driver_id`. Claude can keep calling `problem_reports()` or switch to `admin_reports()`.

Request:

```json
{ "persist": true, "resolved": false }
```

`persist` defaults to true. `resolved: true` returns resolved ops rows.

Response `200`:

```json
{
  "contract": "routing.v1",
  "enabled": false,
  "auto_scan": false,
  "persisted": true,
  "offers_created": false,
  "open": 0,
  "written": 0,
  "reports_rpc": "problem_reports",
  "structured_rpc": "admin_reports",
  "alerts": []
}
```

Each alert has `id`, `fingerprint`, `kind`, `issue`, `details`, `status`, `resolved_at`, `order_id`, `retail_order_id`, `shop_order_id`, `stop_id`, `driver_id`, `customer_name`, `created_at`. Fingerprints stay stable so a second scan updates the same row. A condition that clears is resolved by the scan. An admin resolve stays resolved while the condition is still true. No card number, PaymentIntent id, or secret is stored on the alert.

## `schedule-washhq-intake`

Admin only. Plans which laundry orders WashHQ admits each driving day. Default intake is `routing_dispatch.intake_bags` (80). Whole orders stay together. An order that does not fit waits for the next driving day, and that wait moves its due-back date. Wash turnaround is the next driving day after intake. A Friday intake returns Monday. Christmas (`2026-12-25`) and New Year (`2027-01-01`) are not intake days. Dec 31 is.

The function does not write hosted data, does not rewrite `stops.assigned_driver_id`, and does not create offers. `persisted` is false. `offers_created` is false. Insertion ranking stays off.

Request:

```json
{
  "from_date": "2026-12-14",
  "to_date": "2026-12-28",
  "service_date": "2026-12-28",
  "intake_bags": 80,
  "pickups": [],
  "driver_id": "uuid",
  "persist": false
}
```

If `pickups` is omitted, the function loads `laundry_pickup` stops from `from_date` through `to_date`. `service_date` alone loads the 14 days before that date. Bags come from `stops.expected_bag_count`. A missing count is treated as 1 bag. No customer metric is invented.

When `service_date` is set, `dueBackOrder` lists that day's laundry returns, earliest due-back first. Overflow admissions use the intake date, not the original pickup date. When `driver_id` or `stops` is also sent, `plan` is that driver-day with the same due-back fields.

Response `200`:

```json
{
  "contract": "routing.v1",
  "intakeBags": 80,
  "days": [{ "intakeDate": "2026-12-18", "capacityBags": 80, "usedBags": 80, "remainingBags": 0, "admittedIds": [] }],
  "admissions": [{ "id": "stop", "orderId": "order", "pickupDate": "2026-12-18", "intakeDate": "2026-12-18", "dueBackDate": "2026-12-21", "bags": 2, "overflowDays": 0 }],
  "held": [],
  "waiting": [],
  "dueBack": [{ "dueBackDate": "2026-12-21", "ids": ["stop"], "bags": 2 }],
  "dueBackOrder": [],
  "plan": null,
  "persisted": false,
  "offers_created": false,
  "customer_metrics": "coming_soon"
}
```

`held` is an order with no bag count, or an order larger than the daily intake. `waiting` is an order that did not fit before the horizon ended. Customer miles and CO2 stay `coming_soon` while WashHQ is the Irvine placeholder.

## `simulate-capacity`

Admin only. Given order volume by ZIP and hour, returns the drivers needed, the hours needed, and the on-time rate. App screens do not call this in v1. Claude's admin UI can read it later. This function does not write hosted data, does not rewrite stop assignments, and does not create offers.

Request, one of:

```json
{ "fixture": "oc-pilot-volume" }
```

```json
{
  "service_date": "2026-12-28",
  "volume": [
    { "zip": "92612", "hour": 9, "laundry_pickups": 2, "laundry_bags": 2 }
  ]
}
```

```json
{ "service_date": "2026-12-28" }
```

`volume` rows use a pilot ZIP and an hour from 0 to 23. Counts are `laundry_pickups`, `laundry_returns`, and `retail_orders`. `laundry_bags` and `retail_parcels` are optional totals for that ZIP-hour. When bags are omitted, each laundry order is 1 bag. When parcels are omitted, each retail order is 1 parcel. A bag total smaller than the laundry-order count is refused. A ZIP with no fixture point is refused.

A laundry pickup takes the stored window in `app_settings.pickup_windows` that contains that hour. A return, a store stop, or an hour outside those windows stays untimed. Fixture simulation uses the windows stored by migration 0043 when the live setting is empty: 08:00–11:00, 11:00–14:00, 14:00–18:00.

Volume is placed on the ZIP fixture points in `packages/routing/src/fixtures/ocPilot.ts`. Those points are fixture ZIP centroids. A retail order also uses the fixture store point from the OC pilot day. A hosted `service_date` with no `volume` loads that day's stops and uses their stored coordinates. A hosted stop with no coordinates is left out.

Drivers needed is the smallest fleet of scheduled vans (40 bags, 16 parcels, 08:00–18:00 unless `vehicle` is sent) whose dispatch is feasible. Hours needed is the sum of those route durations. Scheduled hours is that fleet times the shift length. On-time percent uses the same rule as replay: on-time stops over stops that had a window. Untimed stops stay out of that percent. A null `onTimePct` means no stop had a window.

WashHQ intake still caps pickup bags (`routing_dispatch.intake_bags`, default 80). A closed date or an intake overflow returns null drivers and hours. `min_on_time_pct` is optional. When it is sent, the search keeps adding drivers until that rate is met. If no fleet meets it, drivers and hours stay null.

Travel times use the fallback matrix so the same volume always yields the same size. This function does not call Mapbox.

Response `200`:

```json
{
  "contract": "routing.v1",
  "serviceDate": "2026-12-28",
  "source": "fixture",
  "fixture": true,
  "placement": "fixture_zip",
  "driversNeeded": 1,
  "hoursNeeded": 6.455,
  "scheduledHours": 10,
  "onTimePct": 100,
  "onTimeStops": 5,
  "lateStops": 0,
  "untimedStops": 5,
  "orders": 9,
  "stops": 10,
  "intakeBags": 80,
  "intakeUsed": 8,
  "held": [],
  "feasible": true,
  "matrixSource": "fallback",
  "volume": [
    { "zip": "92612", "hour": 9, "laundryPickups": 2, "laundryReturns": 0, "retailOrders": 0, "laundryBags": 2 },
    { "zip": "92604", "hour": 12, "laundryPickups": 2, "laundryReturns": 1, "retailOrders": 0, "laundryBags": 6 },
    { "zip": "92660", "hour": 15, "laundryPickups": 1, "laundryReturns": 0, "retailOrders": 0, "laundryBags": 2 },
    { "zip": "92646", "hour": 10, "laundryPickups": 0, "laundryReturns": 0, "retailOrders": 1, "retailParcels": 1 },
    { "zip": "92614", "hour": 8, "laundryPickups": 0, "laundryReturns": 2, "retailOrders": 0, "laundryBags": 4 }
  ],
  "gap": null,
  "persisted": false,
  "assignments_written": false,
  "offers_created": false,
  "customer_metrics": "coming_soon"
}
```

The OC volume fixture on 2026-12-28 is 1 fixture driver, 6.455 fixture hours, 10 fixture scheduled hours, and 100% fixture on time across the 5 timed pickups. 5 fixture stops had no window. Those numbers are fixture results. A hosted date also returns `fixtureReport`, and every number in that object is a fixture result.

`customer_metrics` stays `coming_soon` while WashHQ is the Irvine placeholder. This function publishes no customer miles or CO2.

## `plan-coroute`

Admin only. Plans one driver-day that carries laundry and same-day retail together. A store pickup may start only after the store opens and the order is pack-ready, and only before the earlier of store close and the evening cutoff (default 17:00). A store that is closed, or an order that cannot be packed before the cutoff, is held with its drop-off. Laundry on that day still routes. The plan includes WashHQ `depot_unload` hub runs when the van fills.

While `routing_coroute` is missing or `enabled` is not true, live planning returns `enabled: false` and `reason: "routing_coroute is off"`. `optimize-driver-route`, `reoptimize-driver-route`, `dispatch-driver-day`, and hosted `route-sustainability` keep today's path until that switch is on. No migration is required: a missing settings row is off. This function does not persist a plan and does not create offers.

`{ "fixture": "coroute-day" }` or `{ "benchmark": true }` runs the fixture benchmark even while the switch is off. Fixture numbers use the fallback matrix and are not hosted miles.

Request:

```json
{ "fixture": "coroute-day" }
```

```json
{ "service_date": "2026-12-28", "driver_id": "uuid" }
```

The fixture day on 2026-12-28 is 38.89 fixture combined miles, 34.77 fixture laundry-only miles, 19.34 fixture retail-only miles, 15.22 fixture miles saved, and 7794 fixture cents of driver cost saved versus separate trips. Driver cost uses $2.50 + $0.35/min + $0.40/mile with an $8 trip minimum. Those figures are fixture results, not hosted route miles. Customer miles and CO2 stay `coming_soon` while WashHQ is the Irvine placeholder.

Local path: `pnpm --filter @rapidual/routing replay -- --fixture coroute-day`.

When `routing_capacity.enabled` is true, `plan-coroute` also honors trunk volume and weight, per-store prep, perishable ceilings, and split carts. While that switch is off, co-route plans stay on bag and parcel counts.

## `plan-capacity-route`

Admin only. Plans one driver-day with physical trunk capacity (laundry bag volume/weight plus retail parcel volume/weight), store prep-time readiness windows, and fragile/perishable max time-in-car ceilings. A multi-retailer cart splits when one long-prep store would miss the same-day SLA: ready stores still drop the same day, and the slow store is held. In the last 30 minutes of a shift, remaining stops match a driver whose home is on the way. Idle drivers can be positioned on the 21 OC pilot ZIP centroids so predicted pickup deadhead falls.

While `routing_capacity` is missing or `enabled` is not true, live planning returns `enabled: false` and `reason: "routing_capacity is off"`. Sub-switches `physical`, `store_prep`, `perishable`, `split_order`, `head_home`, and `idle_position` default on only after the master switch is true, and any one of them can be set false. No migration is required: a missing settings row is off. `optimize-driver-route`, `dispatch-driver-day`, and replay keep today's bag and parcel path. This function does not persist a plan and does not create offers.

`{ "fixture": "capacity-day" }` or `{ "benchmark": true }` runs the fixture benchmark even while the switch is off. Fixture numbers use the fallback matrix and are not hosted miles.

Request:

```json
{ "fixture": "capacity-day" }
```

```json
{ "service_date": "2026-12-28", "driver_id": "uuid" }
```

The fixture day on 2026-12-28 is 41.44 fixture miles, a split that keeps the ready Westcliff store on the same-day SLA while the long-prep store is held, 1 fixture head-home match, and 10.03 fixture deadhead miles saved by positioning 3 idle drivers across the 21 pilot ZIPs. Those figures are fixture results, not hosted route miles. Customer miles and CO2 stay `coming_soon` while WashHQ is the Irvine placeholder.

Local path: `pnpm --filter @rapidual/routing replay -- --fixture capacity-day`.

## `recover-route-disruptions`

Admin only. Recovers a live day after a disruption: re-dispatch remaining stops and refresh ETAs. The switch is `app_settings.routing_recovery.enabled`. A missing setting is off. While the switch is off, the function returns `enabled: false` and does not move stops. Turning the switch on is a separate decision. Prop 22 is unresolved, so this contract does not send offers.

Disruptions:

| kind | What recovery does |
| --- | --- |
| `driver_offline` | Remaining open stops leave that driver. Completed stops stay. |
| `driver_late` | Starts only when the driver is more than 15 minutes behind. The current stop stays. Other open stops may move. |
| `store_unavailable` | Cancels the open store pickup and drop. A drop stays when its pickup is already completed. |
| `customer_reschedule` | Applies the new window the same day, or holds the stop when the customer moves to another date. |

Completed stops keep their driver, status, and `completed_at`. The function does not write `stops.assigned_driver_id`. `assignments_written` is false. `offers_created` is false. `persisted` is false.

Request:

```json
{
  "service_date": "2026-12-28",
  "now_min": 620,
  "drivers": [{ "driverId": "drv-a", "vehicle": { "bags": 40, "parcels": 16, "shiftStartMin": 480, "shiftEndMin": 1080 }, "online": true }],
  "stops": [],
  "disruptions": [{ "kind": "driver_offline", "driverId": "drv-a" }]
}
```

If `stops` is omitted, the function loads that date's stops, including completed ones. If `drivers` is omitted, it uses the assigned driver ids on those stops.

Response `200` while the switch is off:

```json
{
  "contract": "routing.v1",
  "enabled": false,
  "recovered": false,
  "reason": "routing_recovery is off",
  "offers_created": false,
  "assignments_written": false,
  "persisted": false
}
```

When the switch is on, the response adds `assignments` (`driverId`, `stopIds`, `completedStopIds`, `remainingStopIds`, `plan`, `online`), `held`, `cancelledStopIds`, `rescheduledStopIds`, `movedStopIds`, `completedStopsUnchanged`, `onTimePct`, and `lateStops`.

The 10x Orange County fixture `ocPilot10xDay()` is 525 fixture stops and 21 fixture drivers. Local proof: `pnpm exec vitest run packages/routing/src/recovery.stress.test.ts`. That suite requires solver time within 45 seconds and at least 95% on time. Those numbers are fixture results, not hosted stops.

## `score-unit-economics`

Admin only. Pure analytics over route outputs. It does not write hosted data, does not rewrite `driver_shifts`, and does not create offers. `persisted` is false. `offers_created` is false. `app_settings.routing_unit_economics.enabled` defaults false when the row is missing. The function still answers while that switch is off, so a client can integrate against the contract.

Request:

```json
{
  "fixture": "oc-pilot-day",
  "service_date": "2026-12-28",
  "stops": [],
  "vehicle": { "bags": 40, "parcels": 16, "shiftStartMin": 480, "shiftEndMin": 1080 },
  "wash_cost_per_bag_cents": null,
  "persist": false
}
```

`{ "fixture": "oc-pilot-day" }` returns the OC fixture. `{ "service_date" }` loads that day's hosted stops. Admin-supplied `stops` are scored as sent. `persist` is ignored. Wash cost is used only when the caller sends `wash_cost_per_bag_cents`. The engine does not invent a wash cost.

Prop 22 floor for a route or order:

- Engaged time is planned drive + wait + service from the route, unless every stop on that route has `accepted_at` and `completed_at`. Then engaged time is first accept to last complete.
- Engaged miles are the planned route meters `/ 1609.344`.
- Floor cents = ceil(1.20 × applicable minimum wage × engaged hours + mile rate × engaged miles).
- 2026 rates: California minimum wage $16.90 (DIR MW-2026) and Prop 22 mile rate $0.37 (CA State Treasurer). 2027 rates: $17.40 and $0.38. Orange County pilot cities follow the state wage.
- Tips are reported and left out of the floor comparison.
- Scheduled route pay is unset. `prop22Compliant` stays null until recorded offer pay exists. The on-demand formula from migration 0055 is a scenario only: `$2.50 + $0.35/min + $0.40/mi`, `$8` minimum, applied once to the route.

Per-order margin uses hosted `orders.amount_cents` when present. Fixture laundry revenue uses the bag ladder and is labeled fixture. Store merchandise is not treated as Rapidual route revenue. Shop orders use `delivery_cents`. Card fee is the published Stripe estimate 2.9% + 30¢. `marginCents` stays null while wash cost is unset. `marginBeforeWashCents` is revenue minus that card fee and the order's Prop 22 floor.

The shift schedule searches fleets of 1 to 8 scheduled vans, 08:00–18:00. It keeps the feasible fleet with the best on-time percent, then the lowest Prop 22 floor, then fewer drivers. A closed date returns null hours and a gap.

Response `200`:

```json
{
  "contract": "routing.v1",
  "enabled": false,
  "reason": "routing_unit_economics is off",
  "persisted": false,
  "offers_created": false,
  "fixture": true,
  "source": "fixture",
  "rates": { "year": 2026, "minWageCents": 1690, "mileCents": 37, "wageNumerator": 120, "wageDenominator": 100, "source": "CA DIR MW-2026 $16.90; CA Treasurer Prop 22 mile rate $0.37 in 2026" },
  "scheduledPaySet": false,
  "washCostPerBagCents": null,
  "routes": [],
  "orders": [],
  "shifts": { "drivers": 1, "feasible": true, "shifts": [], "candidates": [] },
  "totals": { "engagedSeconds": 0, "prop22FloorCents": 0, "revenueCents": null, "marginCents": null },
  "gap": "wash cost per bag is unset; scheduled route pay is unset"
}
```

OC fixture day on 2026-12-28, fallback matrix, fixture bag ladder: 1 fixture route, 124.86 fixture miles, 8.895 fixture engaged hours, Prop 22 floor 22660 fixture cents, on-demand scenario pay 23925 fixture cents. Optimal fixture shift: 1 driver, recommended 08:07.6–16:53.7, same floor. Those numbers are fixture results, not hosted orders or paid shifts.

## `routing-preflight`

Admin only. Deploy check for TestFlight routing. Simulated probes cover a missing token, a slow Mapbox call, HTTP 429, a network failure, a 5xx, a healthy Matrix, an OC fixture plan on the fallback matrix, and the rule that fallback minutes are not customer ETAs. The function does not write hosted data and does not create offers. `persisted` is false. `offers_created` is false.

The live timeout switch is `ROUTING_MAPBOX_FALLBACK`. Pre-flight reports whether that switch is on. Simulated degradation probes always run, so a deploy can verify the fallback path before the switch is turned on.

Request:

```json
{ "live": false }
```

`live: true` also makes one Mapbox Matrix call when `MAPBOX_SERVER_TOKEN` is set. The token value is not returned or logged. A missing token skips the live call.

Response `200`:

```json
{
  "contract": "routing.v1",
  "enabled": false,
  "switch": "ROUTING_MAPBOX_FALLBACK",
  "ready": true,
  "token_configured": false,
  "token_name": "MAPBOX_SERVER_TOKEN",
  "live": false,
  "persisted": false,
  "offers_created": false,
  "probes": []
}
```

`ready` is true only when every probe passed. Local path: `pnpm --filter @rapidual/routing preflight`. Add `--live` only when `MAPBOX_SERVER_TOKEN` is set in that shell.

## `quote-density-window`

Admin only. Fast quote of ZIP density and a window recommendation. App screens do not call this in v1. This function does not write hosted data, does not change a booked window, and does not create offers. `persisted` is false. `offers_created` is false. Nearby driver ids are real assigned or located drivers only. An empty list means no driver is nearby; the quote does not invent one.

Switches, both default off:

- `app_settings.routing_density.enabled`. A missing row is off.
- `ROUTING_DENSITY`. Unset, `0`, or `false` is off. `1` or `true` turns live quotes on.

While both are off, a live quote returns `enabled: false` and empty windows. `{ "fixture": "oc-density-day" }` or `{ "benchmark": true }` still runs the fixture benchmark.

Request:

```json
{
  "service_date": "2026-12-28",
  "now_min": 480,
  "zip": "92614",
  "kind": "laundry",
  "bags": 2,
  "revenue_cents": 1300,
  "requested_start_min": 900,
  "requested_end_min": 920,
  "window_minutes": 20
}
```

`window_minutes` is clamped to 15–30. Default 20. `kind` is `laundry` or `retail`. If `drivers`, `routes`, or `demand` are omitted, the function loads that date's open stops, assigned remaining routes, and driver locations seen in the last 15 minutes. Travel times for incremental miles use the fallback matrix so the quote stays fast and deterministic. Customer minutes are not published from this function.

A green window has a real nearby driver, pressure at or under 1.25, and added miles at or under 1.75. A discount is offered only on a green window, and only up to 150 cents, 35% of remaining contribution margin, and whatever leaves at least 50 cents of margin after the Prop 22 floor and card fee. If pressure is above 1.5 or no driver is nearby, the surge guardrail sets the discount to 0.

Response `200` while the switch is off:

```json
{
  "contract": "routing.v1",
  "enabled": false,
  "reason": "routing_density is off",
  "persisted": false,
  "offers_created": false,
  "fixture": false,
  "zip": "92614",
  "windows": [],
  "recommendation": null
}
```

The OC density fixture on 2026-12-28, fallback matrix, 20-minute windows: baseline 91.67 fixture miles, 6.548 fixture miles/order, −351.14 fixture cents contribution margin per stop. Nudged: 62.56 fixture miles, 4.469 fixture miles/order, −106.57 fixture cents per stop. Miles/order fall by 2.079. Margin per stop improves by 244.57 fixture cents after 750 fixture cents of bounded discounts. Those numbers are fixture results, not hosted orders. Local path: `pnpm --filter @rapidual/routing density`.

## `compare-solver-replay`

Admin only. Shadow-mode comparison of solver configs on realistic OC demand days. Writes nothing. Creates no offer. `persisted` is false. `assignments_written` is false. `app_settings.routing_solver_replay.enabled` defaults off. Fixture comparison still answers while the switch is off.

Demand-day fixtures: `oc-pilot-day`, `oc-volume-day`, `oc-coast-day`, `oc-inland-day`. ZIP centroids, not hosted bookings. Configs: `naive`, `optimize` (production baseline), `dispatch-2`, `dispatch-3`.

KPI fields: `onTimePct`, `milesPerOrder`, `prop22NetMarginCents` (revenue minus card fee and Prop 22 floor; wash left out), `co2SavedKg` versus naive `seq` at 400 g per vehicle mile.

CI runs `pnpm --filter @rapidual/routing replay-compare`. The production `optimize` solver must keep:

| Day | on-time % | miles/order | Prop 22 net margin | CO₂ saved |
| --- | --- | --- | --- | --- |
| oc-pilot-day | ≥ 100 | ≤ 6.2 | ≥ 3200¢ | ≥ 30 kg |
| oc-volume-day | ≥ 100 | ≤ 4.3 | ≥ −3800¢ | ≥ 0.2 kg |
| oc-coast-day | ≥ 100 | ≤ 5.9 | ≥ 2700¢ | ≥ 3 kg |
| oc-inland-day | ≥ 100 | ≤ 4.5 | ≥ −3100¢ | ≥ 14 kg |

`optimize` must also not lose on-time % or miles/order versus naive `seq` on those days. Fixture numbers, not hosted orders.

Request:

```json
{ "fixture": "oc-demand-days" }
```

A `service_date` loads hosted stops and compares the same configs. Hosted Prop 22 margin is null when order revenue is unknown.

## `watch-dispatch`

Admin only. Detects stuck on-demand dispatches, assigned stops still pending after their window, silent driver GPS dropouts (no ping for 3 minutes while stops are open), and orphaned or stale on-demand card holds. Returns structured alert payloads. `auto_scan` is false. `persisted` is false. Creates no offer. Does not write stop assignments. Does not change Stripe webhook handlers.

`app_settings.routing_dispatch_watchdog.enabled` and `auto_recover` default off. Detection still answers while the switch is off. Recovery plans only when both switches are on and `recover` is true. A second call with the same `already_applied` fingerprints is a no-op.

Hold recovery, when armed, calls the existing `settle-job-holds` / `claim_job_holds` ops path for jobs that ended. A completed job whose hold is still open is alert-only. Capture is never automatic. Stripe PaymentIntent ids are not returned.

Request:

```json
{ "fixture": "watchdog-day", "recover": false }
```

## `record-carbon-telemetry`

Admin only. Plans each real driver-day as one co-routed multi-stop trip, then plans every order on that day as its own solo trip from WashHQ and back. Miles and CO2 follow `docs/metrics.md`:

- `solo_m` is the dedicated round trip for that order's stops on that service date
- `combined_m` is the co-routed driver-day, including depot legs
- `attributed_m` splits `combined_m` in proportion to each order's `solo_m` (`solo_share`)
- `saved_m = solo_m - attributed_m` (a negative figure is kept)
- `miles = saved_m / 1609.344`
- `co2_kg = saved_miles * 400 / 1000`

The stored meters reconstruct the published miles. Fixture numbers are labeled `fixture` and are never stored. Hosted admin measurements are stored in `carbon_route_days` and `carbon_order_telemetry` (migration 0096) unless `persist` is false. Rows measured while WashHQ is a placeholder keep `depot_placeholder = true` and never enter the customer rollups.

`app_settings.routing_carbon_telemetry.enabled` defaults false. Home and other customer screens read `carbon_home()`, `carbon_for_user()`, `carbon_for_order()`, and `carbon_network()`. Those RPCs return `customer_metrics: "coming_soon"` and null `miles_saved` / `co2_kg` while the switch is off or `depots.washhq.is_placeholder` is true. Zero placeholder numbers leak to customers. This function does not change app screens and does not create offers.

Request:

```json
{ "service_date": "2026-12-28", "persist": true }
```

`{ "fixture": "oc-pilot-day" }` returns the OC fixture beside no hosted write. When `service_date` is set, the fixture report is returned beside the hosted routes.

The OC fixture day on 2026-12-28 is 124.86 fixture combined miles, 312.24 fixture solo-trip miles, 187.38 fixture miles saved, and 74.95 fixture kg CO2. Those figures use the fallback matrix and are fixture results, not hosted route miles.

## `model-washhq-throughput`

Admin only. Models one hub's intake queue and wash/dry/fold line so dispatch can pace laundry pickups and promise a return window the plant can meet. Default plant rates are wash 10, dry 10, and fold 8 bags/hour from 08:00 to 18:00, which is 80 bags a day. The fold stage is the default bottleneck. Queue depth is bags already waiting plus bags admitted that day, processed hour by hour.

Scheduled returns use 08:00–18:00 on the due-back date. On-demand returns use 08:00–20:00. The due-back floor stays the next driving day, and a Friday intake returns Monday. If the queue cannot finish in the plant day, the due-back date slips by driving days. `pacedIntakeBags` is remaining plant capacity after the starting queue, capped by daily intake.

While `routing_washhq_throughput` is missing or `enabled` is not true, live modeling returns `enabled: false` and `reason: "routing_washhq_throughput is off"`. Dispatch keeps the 80-bag intake cap and next-driving-day turnaround. `{ "fixture": "oc-pilot-day" }` or `{ "benchmark": true }` still returns the fixture benchmark. No migration is required. This function does not persist a plan and does not create offers.

Request:

```json
{ "fixture": "oc-pilot-day" }
```

```json
{
  "service_date": "2026-12-28",
  "queue_bags": 0,
  "mode": "scheduled",
  "pickups": []
}
```

The OC fixture on 2026-12-28 is 14 fixture pickup bags, paced intake 80, queue end 0, and a Friday fixture intake that returns Monday 2026-12-21. Two fixture drivers on one Irvine hub are 143.39 fixture miles. The same day split across Irvine and a fixture coast hub at the 92660 centroid is 101.5 fixture miles, 41.89 fixture miles saved. Those figures are fixture results, not hosted miles. Customer miles and CO2 stay `coming_soon` while WashHQ is the Irvine placeholder.

Local path: `pnpm --filter @rapidual/routing throughput`.

## What v1 does not promise


- No app screen reads these functions yet.
- No driver offer is created.
- Customer miles and CO2 stay "coming soon" while WashHQ is Irvine, CA 92614.
- Pricing is unchanged.
- A live pickup ETA is not shown when Mapbox did not return one.
- `schedule-washhq-intake` computes the intake plan and does not persist it.
- `recover-route-disruptions` stays off until `routing_recovery.enabled` is true. It does not write stop assignments.
- `score-unit-economics` scores margin and Prop 22 floors. It does not set driver pay, turn the switch on, or send offers.
- The live Mapbox timeout and circuit stay off until `ROUTING_MAPBOX_FALLBACK` is turned on.
- `quote-density-window` stays off until `routing_density.enabled` or `ROUTING_DENSITY` is on. It does not rewrite windows, change listed prices, or send offers.
- `compare-solver-replay` stays off until `routing_solver_replay.enabled` is true. Fixture comparison still answers. It does not write hosted routes.
- `watch-dispatch` stays off until `routing_dispatch_watchdog.enabled` is true. Automatic recovery stays off until `auto_recover` is true. It does not mutate Stripe webhook handlers.
- Customer carbon RPCs stay unpublished until `routing_carbon_telemetry.enabled` is true and the real WashHQ address is set.
- `plan-capacity-route` stays off until `routing_capacity.enabled` is true. It does not write stop assignments.
- `model-washhq-throughput` stays off until `routing_washhq_throughput.enabled` is true. Multi-hub routing stays off until `routing_multi_hub.enabled` is true.
- Adding a second WashHQ hub is a `depots` data change. The Irvine 92614 placeholder row stays `washhq`.
