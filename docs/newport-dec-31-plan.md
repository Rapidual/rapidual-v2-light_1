# Newport Beach pickup plan, Thursday December 31

Contract: `routing.v1`. See `docs/routing-api.md`.

Newport Coast (`oc-newport-coast`) normally picks up on Friday. Friday, January 1 is closed, so the route has a one-time pickup on Thursday, December 31. That laundry returns Monday, January 4. Christmas Day, December 25, stays closed. Scheduled pickups stay Monday–Friday, 08:00–18:00.

This plan is produced by Routing 1.0. It does not write hosted stops, does not persist a `route_plans` row, and does not create driver offers. Insertion ranking stays off. Customer miles and CO2 stay coming soon while WashHQ is the Irvine placeholder.

## Reproduce

```bash
pnpm exec vitest run packages/routing
pnpm --filter @rapidual/routing replay -- --fixture newport-dec-31
```

The same result is `planNewportDec31()` in `@rapidual/routing`. Admin replay: `{ "fixture": "newport-dec-31" }` on `replay-route-day`.

When hosted stops exist for `2026-12-31`, replay that service date. The fixture is not a substitute for booked orders.

## Fixture inputs

- Depot: WashHQ placeholder, Irvine, CA 92614.
- Vehicle: 40 bags, 16 parcels, shift 08:00–18:00.
- Stops: one fixture pickup at each Newport Coast ZIP centroid (`92625`, `92657`, `92660`, `92661`, `92662`, `92663`).
- Each stop carries a fixture unit of 1. That is not a booked bag count.
- No booking window is invented. `onTimePct` is null until real `orders.scheduled_for` windows exist.
- Travel times: fallback matrix (haversine × 1.3 at 18 mph) unless `MAPBOX_SERVER_TOKEN` is set on a hosted call.

## Fixture route

Optimized order, then WashHQ unload:

1. `nb-pu-92663` Newport Beach
2. `nb-pu-92660` Newport Beach
3. `nb-pu-92662` Newport Beach
4. `nb-pu-92661` Newport Beach
5. `nb-pu-92625` Corona del Mar
6. `nb-pu-92657` Newport Coast
7. `depot-return` WashHQ

Fixture scores on the fallback matrix: 27.14 optimized miles, 32.29 naive `seq` miles, 5.15 fixture miles saved, 6 untimed stops, `onTimePct` null. Those figures are fixture results, not hosted route miles and not customer-facing numbers.

A Thursday driver-day may also hold other routes' hosted stops. This fixture covers the Newport extra pickup only.
