# Rapidual routing engine (design)

Status: implemented on this branch. Do not merge this PR. No app screens change.
On-demand insertion stays off.

```bash
pnpm --filter @rapidual/routing typecheck
pnpm exec vitest run packages/routing
pnpm --filter @rapidual/routing replay
pnpm --filter @rapidual/routing capacity
pnpm --filter @rapidual/routing preflight
pnpm --filter @rapidual/routing density
```

## Algorithm

Pickup-and-delivery VRP for one driver-day, solved in-house.

Stops: retail store pickup then customer drop; laundry customer pickup then
WashHQ; WashHQ then customer return. Precedence, time windows, bag and parcel
capacity, driver shift, and the WashHQ depot are hard constraints.

Construction: cheapest feasible insertion in window-tightness order.
Improvement: relocate and 2-opt; a move that breaks a constraint is rejected.
Ties break by stop id, so the same input always yields the same route.

Travel times: Mapbox Matrix (`mapbox/driving`) when `MAPBOX_SERVER_TOKEN` is
set. Otherwise a deterministic fallback: haversine miles × 1.3 road factor at
18 mph. Directions is used only to persist per-leg miles and seconds after the
sequence is chosen. Matrix results are cached by coordinate list for 6 hours.
A request stops calling Mapbox after 25 Matrix calls, and the month stops at
100,000 elements, the documented free tier. A missing token, a Mapbox failure,
or either cap uses the fallback.

The live timeout, HTTP 429 circuit, and in-request skip after consecutive
failures stay off until `ROUTING_MAPBOX_FALLBACK` is `1` or `true`. Deploy
pre-flight is `pnpm --filter @rapidual/routing preflight`. It simulates a slow,
rate-limited, and unavailable Mapbox and checks that the OC fixture still
sequences on the fallback matrix. Customer pickup minutes stay unpublished
unless Mapbox returned them.

### Why not Mapbox Optimization v2

Optimization v1 cannot model shipments, capacity, or windows (12 coordinates).
Optimization v2 can, and is still a public beta that needs an access request
and an async submit/poll loop. Rapidual also has a custom load rule: laundry
returns start on the van at WashHQ, retail parcels do not. The in-house solver
keeps that rule, runs in CI without Mapbox, and stays deterministic. Matrix
plus the heuristic is the production path. v2 can be compared later on replay
days once it is generally available.

## Data model

Reads the Release 1.0 tables: `stops`, `orders`, `retail_orders`,
`driver_shifts`, `depots`. Builds on the 1.1 shape without requiring those
migrations: laundry is `order_id` + `laundry_pickup` / `laundry_return`; a
store order is `retail_order_id` or `shop_order_id` + one `retail_store_pickup`
per store and one `retail_dropoff`; a driver-day is `assigned_driver_id` +
`service_date` + `seq`. On-demand jobs still become those same stop kinds.
This package does not call `create_offer` and does not send driver offers.

One new migration, `0071_routing_engine.sql`, on top of Release 1.1 (0070).
It can run twice and rolls back cleanly.

Adds `route_plans` and `route_plan_stops` (ETA, meters, seconds per stop and
per route) and `app_settings.routing_insertion` defaulting to off.

`0075_route_sustainability.sql` stores per-route combined, laundry-only, and
store-only meters, miles saved, and CO2. Customer miles stay unpublished
while WashHQ is a placeholder. Fixture measurements are not stored.

`0076_mapbox_guardrails.sql` caches Matrix results and counts monthly
elements. The token is not stored.

`0077_live_eta_quote.sql` answers ZIP coverage and scheduled windows for
`quote-pickup-eta`. The quote switch stays off. Customer minutes come only
from a Mapbox Matrix result.

`0078_ops_alerts.sql` writes late stops, a stuck driver, failed payments, and
refund mismatches to the admin Reports feed. It applies after 0077. Automatic
scanning stays off.

`0096_carbon_telemetry.sql` stores per-order solo-trip meters versus the
co-routed share, plus customer and platform rollups. `carbon_home()` is the
Home read. Customer miles stay unpublished while WashHQ is a placeholder or
`routing_carbon_telemetry.enabled` is false. Fixture measurements are not stored.

## API

The versioned contract is `docs/routing-api.md` (`routing.v1`).

| Function | Caller | Does |
| --- | --- | --- |
| `optimize-driver-route` | admin | Sequence one driver-day, persist ETAs and miles |
| `rank-route-insertion` | future on-demand dispatch | Rank live routes by added minutes, on-time risk, and route efficiency. Returns disabled while the flag is off. Never creates an offer. |
| `replay-route-day` | admin | Replay the OC fixture, a service date, or stops an admin sends. Daily report: miles, stops/hour, on-time %, miles saved vs naive `seq`. Hosted pickups load the window stored on the order. Untimed stops stay out of on-time %. Does not write hosted data. |
| `route-sustainability` | admin | Per-route miles saved and CO2 versus separate laundry and store trips. Customer figures stay coming soon while WashHQ is a placeholder. |
| `quote-pickup-eta` | signed-in customer | Pre-checkout coverage for the 21 pilot ZIPs, Mon–Fri scheduled windows, and a Mapbox pickup ETA. Fallback minutes are not returned. The quote switch stays off. |
| `scan-ops-alerts` | admin | Detects late stops, a stuck driver, failed payments, and refund mismatches. Writes them to the admin Reports feed (`problem_reports`). Automatic scanning stays off. Creates no offer. |
| `schedule-washhq-intake` | admin | Plans WashHQ intake at 80 bags and next-driving-day turnaround. Surfaces due-back order on the driver plan. Does not write hosted data or create offers. |
| `simulate-capacity` | admin | Order volume by ZIP and hour in; drivers needed, hours needed, and on-time rate out. Fixture ZIP points now. Hosted stops later. Writes nothing. |
| `plan-coroute` | admin | Batches same-day retail store pickups with laundry and WashHQ hub runs. Honors store hours, pack-ready lead time, and the 5 PM cutoff. Off until `routing_coroute.enabled` is true. The fixture benchmark still answers while the switch is off. |
| `plan-capacity-route` | admin | Trunk volume/weight, store prep windows, perishable time-in-car, split multi-store carts, head-home matching, and idle positioning across 21 OC ZIPs. Off until `routing_capacity.enabled` is true. The fixture benchmark still answers while the switch is off. |
| `recover-route-disruptions` | admin | Re-dispatches remaining stops and refreshes ETAs after a driver goes offline, runs more than 15 minutes late, a store cancels, or a customer reschedules. Completed stops stay. The `routing_recovery` switch stays off. Creates no offer. |
| `score-unit-economics` | admin | Scores per-order margin, Prop 22 engaged time and miles, and Orange County shift schedules from route outputs. Analytics only. The switch defaults off. Creates no offer. |
| `routing-preflight` | admin | Checks that routing still plans when Mapbox is slow, rate-limited, or unavailable. Does not write hosted data. The live timeout switch stays off. |
| `quote-density-window` | admin | Quotes ZIP supply/demand pressure, green windows where a real driver is already nearby, and Prop 22-bounded discounts. Off until `routing_density.enabled` or `ROUTING_DENSITY` is on. Creates no offer. |
| `compare-solver-replay` | admin | Shadow-mode replay of candidate solver configs on OC demand days. KPI diff: on-time %, miles/order, Prop 22 net margin, CO₂ saved. CI regression gates. The switch defaults off. Writes nothing. |
| `watch-dispatch` | admin | Stuck dispatches, silent GPS dropouts, and orphaned or stale payment holds. Structured alerts. Recovery stays off. Hold recovery uses `settle-job-holds`. Does not change Stripe webhook handlers. |
| `record-carbon-telemetry` | admin | Persists co-routed versus solo-trip miles and CO2 per order, then customer and platform rollups. Customer RPCs stay unpublished while the switch is off or WashHQ is a placeholder. |
| `model-washhq-throughput` | admin | Models WashHQ queue depth and wash/dry/fold turnaround, paces laundry pickups, and returns realistic return windows. Off until `routing_washhq_throughput.enabled` is true. The fixture benchmark still answers while the switch is off. |

10x Orange County stress day: `ocPilot10xDay()` is 525 fixture stops and 21 fixture drivers. `pnpm exec vitest run packages/routing/src/recovery.stress.test.ts` requires the solver to finish within 45 seconds and stay at or above 95% on time, including a mid-route chaos recovery. Fixture numbers, not hosted stops.

Local replay: `pnpm --filter @rapidual/routing replay -- --fixture oc-pilot-day`

Shadow-mode solver comparison and CI gates: `pnpm --filter @rapidual/routing replay-compare`

Newport Beach one-time pickup, Thursday 2026-12-31: `pnpm --filter @rapidual/routing replay -- --fixture newport-dec-31`. The same plan is `planNewportDec31()`. Fixture ZIP centroids, not booked orders. That laundry returns Monday 2027-01-04. Closed dates stay 2026-12-25 and 2027-01-01.

Local capacity fixture: `pnpm --filter @rapidual/routing capacity`

Co-route benchmark, Monday 2026-12-28: `pnpm --filter @rapidual/routing replay -- --fixture coroute-day`. Combined fixture miles 38.89 versus 54.11 on separate laundry and store trips, 15.22 fixture miles saved, 7794 fixture cents saved. The live switch stays off.

Density nudge benchmark, Monday 2026-12-28: `pnpm --filter @rapidual/routing density`. Fixture windows are 20 minutes. Baseline: 91.67 fixture miles, 6.548 fixture miles/order, −351.14 fixture cents contribution margin per stop. Nudged onto green windows: 62.56 fixture miles, 4.469 fixture miles/order, −106.57 fixture cents per stop, after 750 fixture cents of Prop 22-bounded discounts. Those numbers are fixture results. The live switches `app_settings.routing_density.enabled` and `ROUTING_DENSITY` stay off. A missing settings row is off.

Capacity benchmark, Monday 2026-12-28: `pnpm --filter @rapidual/routing replay -- --fixture capacity-day`. Fixture miles 41.44, split cart keeps the ready store on the same-day SLA, 1 head-home match, 10.03 fixture deadhead miles saved by idle positioning. The live switch stays off.

WashHQ throughput fixture, Monday 2026-12-28: `pnpm --filter @rapidual/routing throughput`. 14 fixture pickup bags, paced intake 80, Friday intake returns Monday. Two fixture drivers on one hub are 143.39 fixture miles; the same day with a fixture coast hub is 101.5 fixture miles. Both live switches stay off. Hub lookup reads `depots`. The Irvine 92614 placeholder stays `washhq`.

## Mapbox cost (list price, after the free tier)

Matrix is billed per element. A 16-stop day + depot is 17 coordinates → 289
elements. Directions after sequencing is one request (chunked above 25).

| Item | Elements / requests | After 100k free | At pilot (under free tier) |
| --- | --- | --- | --- |
| One optimized route (Matrix) | 289 elements | ~$0.0006 | $0 |
| Persist legs (Directions) | 1 request | ~$0.002 | $0 |
| One insertion check | ~40–80 elements | ~$0.0001 | $0 |
| Replay one driver-day | same as optimize | ~$0.003 | $0 |
| Optimization v2 (not chosen) | 1 beta request + still need Matrix/Directions for persisted miles | unknown beta billing | n/a |

50 routes/day × 289 elements ≈ 430k elements/month, about $660 after the free
tier, plus Directions. Early OC volume stays inside the free 100k.

Customer-facing miles saved and CO2 stay "coming soon" while
`depots.washhq.is_placeholder` is true (Irvine, CA 92614).
