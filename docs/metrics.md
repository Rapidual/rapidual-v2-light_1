# What the numbers mean

Admin → Account → **Numbers**. The server works them out from real orders, stops, and jobs each time the screen opens (`business_metrics()`, migration 0060). Nothing is stored, sampled, or estimated.

- A range is the last 7, 30, or 90 days, today included, in Pacific time.
- A dash means there's nothing to measure yet. It's never shown as zero.
- A percent always shows the count behind it, because 1 of 1 is also 100%.

## Money

| Number | Means | Doesn't include |
| --- | --- | --- |
| Charged | The full price of orders counted in the range that are fully paid, trip and night fees included | Tips, cancel fees, store orders, or an order that's only partly paid |
| Refunded | What went back to cards in the range, for any reason | Refunds made by hand in Stripe |
| Tips | Tips charged in the range. All of it belongs to drivers. | Tips that failed or are waiting |
| Owed to drivers now | Trips, tips, and cancel fees a driver has earned that no payout has sent. **It ignores the range.** | Pay for scheduled routes |
| Owed to us now | Every counted order that isn't paid, less what a card hold already covered. **It ignores the range,** because an old debt is still owed. | Orders not counted yet |

**Charged is before Stripe's fees, refunds, and disputes.** Stripe's own reports are the record for those.

## Laundry

| Number | Means |
| --- | --- |
| Pickups | Laundry pickups a driver finished |
| Bags | Bags WashHQ counted. Not the number booked. |
| Back on the promised day | Returns finished on or before the day on the stop. If an admin moves a return to a later day, it's measured against the new day. |
| Bag count changed | Orders where WashHQ counted a different number than was booked |

## Customers

| Number | Means |
| --- | --- |
| Ordered | People who placed an order in the range |
| New | People whose first order ever was in the range |
| Came back | People who ordered in the range and have ordered more than once, ever |
| Average rating | The average of the driver, timing, and quality scores |

Deleted accounts drop out of these three counts. Their orders still count in Money and Laundry.

## Pick up now

These show once there has been a request.

| Number | Means |
| --- | --- |
| Requests | Pickups whose card hold went through |
| Got a driver | Requests a driver accepted at least once |
| Heard "nobody nearby" | Requests that reached that screen, even if a driver was found after |
| Time to a driver | From the hold to the first driver accepting. The middle one, and the slowest 1 in 10. |
| Offers accepted | Out of every offer that ended. A driver who accepted and handed it back still counts as accepting. |
| Driver pay | What drivers were promised for trips they took and kept. It isn't paid out by the app yet. |

## The live board

Admin → Account → **Pick up now** refreshes every 10 seconds. Pickups that need a look come first:

| Flag | When |
| --- | --- |
| No driver | 3 minutes of searching |
| Driver's phone is quiet | No location for 3 minutes before pickup. At 6 minutes the job goes to someone else. |
| At the door | 15 minutes since the driver arrived |
| Not at WashHQ | 90 minutes since the bags were picked up |
| No return driver | 20 minutes since the laundry was ready |
| Card hold ending | Less than 48 hours left on the hold, and the bags aren't counted |

## Not measured yet

- **Miles and CO2.** They need the real WashHQ address.
- **What a bag costs to wash,** so there's no profit number. I need that cost from you.
- **Store orders,** until checkout is built.

## Each day, and the live board

From `admin_daily()` and `admin_live_board()` (0083). Days are Pacific.

| Number | What it counts |
|---|---|
| On time | A scheduled pickup is on time when the driver arrived inside the window the customer picked. With no recorded arrival, the time it was finished counts, which is later and so never flatters us. A return is on time on the day it was due. Store orders and on-demand trips aren't in it |
| Stops an hour | Finished stops divided by time on shift. Blank for the first 15 minutes of a shift |
| Miles left | The routing engine's distance for the stops a driver hasn't finished, and the drive back to WashHQ. Blank until it has planned one, and once the stops are done. It uses the stand-in WashHQ address until the real one is set, and the screen says so |
| Replay | The routing engine's `replay-route-day`, from the day's real stops. Its practice day is never shown |

## Founder ops

From `founder_ops_kpis()`, `founder_ops_daily()`, and `generate_founder_ops_digest()` (0102). Off until `founder_ops.enabled` is true. Automatic digest generation stays off. Days are Pacific. Nothing is sampled or filled in.

| Number | What it counts |
|---|---|
| Laundry orders | Laundry orders booked that day |
| Retail orders | Shop orders with a `placed_at` that day, plus paid cart orders created that day |
| On time | Same rule as Each day above. The percent is blank when no stop that day had a promise |
| WashHQ turnaround | Hours from the first bag scanned in at WashHQ, or the bag count if that scan is missing, to the finished return. Only orders whose return finished that day. Blank when there is none |
| Unmet store searches | A suggested store, text name only, once three people have asked and it is not signed or passed |
| Unmet product searches | A shop search that found nothing, once three shoppers looked in the last 30 days. The term only |
| Open problem reports | Customer reports still open or under review, counted by issue. No names or details |
| SLA breaches | The same waits as the live board, open ops alerts, a shop order past its confirm time, and a return still out after its due day. Ids and kinds only |

## Route miles and CO2

These formulas are what a planned driver-day stores. They do not change the Admin Numbers screen.

- Miles for a route: `miles = distance_m / 1609.344`.
- Miles saved on a dual day: `saved_m = laundry_only_m + retail_only_m - combined_m`, then `saved_miles = saved_m / 1609.344`. A negative figure is kept.
- CO2: `co2_kg = saved_miles * co2_g_per_vehicle_mile / 1000`. The factor is **400 g CO2 per vehicle mile** (US EPA EPA-420-F-23-014, June 2023).

`route-sustainability` measures those figures from the planned combined route and the same stops planned as a laundry-only trip and a store-only trip. Admin measurements are stored per route. A service date with no hosted stops is a gap, not zero miles.

`record-carbon-telemetry` uses a second, auditable counterfactual: the same orders driven as solo trips. Combined co-routed meters are compared with the sum of those solo-trip meters. Each order stores `solo_m`, `attributed_m`, and `saved_m = solo_m - attributed_m`. Customer and platform rollups sum only rows measured after WashHQ is confirmed. Home reads `carbon_home()`.

WashHQ is still the Irvine, CA 92614 placeholder (`depots.washhq.is_placeholder = true`). Routing and ETAs may use that point. **Customer-facing miles saved and CO2 stay "coming soon"** until the real address is set and `washhq_confirmed()` is true. Carbon telemetry also stays unpublished while `routing_carbon_telemetry.enabled` is false. The API contract is `docs/routing-api.md`.
