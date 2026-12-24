# Routing API v1

Contract id: `routing.v1`.

This is the promise for Drive mode, on-demand offer cards, the Admin route board and replay, and customer ETAs. App screens are not changed by the routing PR. A client may depend on every field named here. Adding a field is allowed. Removing or renaming a field, or changing a unit, is `routing.v2`.

TypeScript types: `packages/routing/src/api.ts`, exported from `@rapidual/routing`.

All three functions are `POST`. The caller sends a signed-in admin JWT. A missing or non-admin session returns `401` `{ "error": "admin only" }`. Any other method returns `405`.

Secret names only: `MAPBOX_SERVER_TOKEN`. When it is unset, travel times use the fallback (haversine miles × 1.3 at 18 mph) and `plan.matrixSource` is `fallback`.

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

A planned stop adds `seq`, `etaMin`, `waitMin`, `lateMin`, `legMeters`, `legSeconds`, `loadBags`, `loadParcels`. `kind` may also be `depot_unload` (WashHQ). Those rows have no customer stop id.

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
    "matrixSource": "fallback",
    "peakBags": 0,
    "peakParcels": 0
  }
}
```

`persist` defaults to true. The plan is written to `route_plans` and `route_plan_stops` (migration 0071). `persisted` is true only when that write succeeded. A second call for the same driver and date replaces the stored plan.

`customer_metrics` is `coming_soon` while WashHQ is the Irvine placeholder, and `ready` only after `depots.washhq.is_placeholder` is false. Customer-facing miles and CO2 stay "coming soon" in the first case. The formula is in `docs/metrics.md`.

Drive mode may show `sequence[].etaMin` for the signed-in driver's own day only after a later read path exists. v1 stores those ETAs for admins (`route_plan_stops`, admin select). It does not add a customer or driver read policy.

## `rank-route-insertion`

On-demand offer cards call this later. v1 never creates an offer.

Request:

```json
{
  "candidate": { "kind": "laundry_on_demand", "stops": [] },
  "routes": []
}
```

`candidate.kind` is `laundry_on_demand` or `store_order`. Each live route is `{ driverId, plan, stops, vehicle, depot, serviceDate }`.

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

When the flag is on, each offer has `driverId`, `addedMinutes`, `addedMeters`, `onTimeRisk` (0 to 1), `feasible`, `reason`, and `sequenceIds`. Offers are ranked with feasible routes first, then lower added minutes. Default cap: 10 added minutes (`routing_insertion.max_added_minutes`).

## `replay-route-day`

Admin replay reads this.

Request: `{ "fixture": "oc-pilot-day" }`, or `{ "service_date", "stops", "vehicle" }`. The default fixture is the golden OC day (21 pilot ZIPs).

Response `200`:

```json
{
  "contract": "routing.v1",
  "serviceDate": "2026-12-28",
  "optimized": { "distanceMeters": 0, "miles": 0, "stops": 0, "hours": 0, "stopsPerHour": 0, "onTimePct": 0, "lateStops": 0 },
  "naive": { "distanceMeters": 0, "miles": 0, "stops": 0, "hours": 0, "stopsPerHour": 0, "onTimePct": 0, "lateStops": 0 }
}
```

`naive` is the same stops in database `seq` order. `stopsPerHour` is `stops / hours`. `onTimePct` is on-time stops over stops that had a window result.

## What v1 does not promise

- No app screen reads these functions yet.
- No driver offer is created.
- Customer miles and CO2 stay "coming soon" while WashHQ is Irvine, CA 92614.
- Pricing is unchanged.
