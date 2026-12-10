# Edge Functions

| Function | Called by | Purpose |
|---|---|---|
| `stripe-setup-laundry` | consumer schedule flow | SetupIntent (`usage: off_session`) so the pickup can be charged later. Returns a PaymentSheet setup secret. `action: "confirm"` stores the payment method on the order after Stripe says the setup succeeded. |
| `stripe-record-bag-count` | WashHQ desk in the driver app | Records the real bag count and creates an off-session PaymentIntent for the server ladder. Does **not** mark the order paid. |
| `stripe-charge-cart` | consumer cart | Creates the retail order and a PaymentIntent from `retail_products`. Client prices are ignored. |
| `stripe-charge-tip` | consumer rating | PaymentIntent for a tip. Webhook writes `tip_cents` only if it matches the stored amount and customer. |
| `stripe-payment-methods` | consumer wallet | List, save, detach, or default a card. |
| `stripe-webhook` | Stripe | Signature-verified. Endpoint: `https://<ref>.supabase.co/functions/v1/stripe-webhook`. Marks laundry/cart paid, or records a tip, only when the PaymentIntent matches the row. Also saves a laundry card on `setup_intent.succeeded`. |
| `send-push` | ops / DB webhook | Push + inbox. Requires the `PUSH_FN_SECRET` function secret, sent as `x-push-secret`. |
| `delete-account` | consumer profile | Deletes the auth user. |
| `compute-route-distances` | service role or an admin, nightly | Fills `route_day_distances` and `route_day_legs` from completed stops. Refuses with `depot_not_configured` and writes nothing while the depot lat/lng are null. |
| `stripe-charge-bag` | nothing | Retired. Returns 410. Do not charge from a client bag count. |

`stripe-subscribe` and `stripe-portal` are not part of this app.

## Why a SetupIntent, not a 7-day authorization

The bag count happens at WashHQ after the route runs, and a pickup can be scheduled more than a week out. A manual-capture PaymentIntent expires in about 7 days and would hold an estimate that may be wrong. A SetupIntent saves the card with `usage: off_session` and does not expire. The tradeoff: funds are not held, so the later charge can be declined. `stripe-record-bag-count` leaves `payment_status = failed` in that case and can be retried after the customer updates the card.

## Required secrets

```bash
supabase secrets set STRIPE_SECRET_KEY=sk_test_...
supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_...
supabase secrets set WASHHQ_FN_SECRET=...   # or set profiles.is_washhq for staff accounts
supabase secrets set PUSH_FN_SECRET=...     # required. send-push rejects calls without it.
supabase secrets set MAPBOX_SERVER_TOKEN=sk.YOUR_MAPBOX_SERVER_TOKEN
# Optional. Defaults to washhq. This is an id, not a coordinate.
# supabase secrets set DEPOT_ID=washhq
# SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are injected automatically.
```

Schema changes are not applied by `functions deploy`. `supabase db push` needs a direct Postgres connection. If that port is blocked, run the migration files in order through the Management API SQL endpoint instead.

Stripe's webhook endpoint is `https://<ref>.supabase.co/functions/v1/stripe-webhook` (events: `payment_intent.succeeded`, `setup_intent.succeeded`). The older `*.functions.supabase.co` host is not the one this project uses.

There are no Stripe Price IDs to create. Laundry amounts are computed in code. Marketplace amounts come from `retail_products`.

## Deploy

```bash
supabase functions deploy stripe-setup-laundry stripe-record-bag-count stripe-charge-cart stripe-charge-tip stripe-payment-methods stripe-webhook send-push delete-account compute-route-distances
```

`config.toml` sets `verify_jwt = false` for `stripe-webhook`, `send-push`, and `stripe-record-bag-count`. Those functions authenticate themselves (Stripe signature, `x-push-secret` checked against the `PUSH_FN_SECRET` function secret, `x-washhq-secret` or an `is_washhq` user). `send-push` does not run until `PUSH_FN_SECRET` is set. `compute-route-distances` keeps `verify_jwt = true` and then allows only the service role or a profile with `is_admin`.

## Route distances

`compute-route-distances` reads the depot with `select lat, lng from depots where id = DEPOT_ID` (`DEPOT_ID` defaults to `washhq`). If that row is missing or either coordinate is null, the response is `{ "ok": false, "code": "depot_not_configured" }` and nothing is written. There is no fallback coordinate in the function. The Mapbox token is the `MAPBOX_SERVER_TOKEN` function secret. Do not log it.

The body is `{ "service_date"?: "YYYY-MM-DD", "driver_id"?: "<uuid>", "force"?: boolean }`. An empty body recomputes yesterday and today in America/Los_Angeles when `max(stops.updated_at)` or `depots.updated_at` is newer than `computed_at`, or when the stored status is `failed`. `force: true` recomputes the selected days anyway.

Completed stops are ordered by `completed_at`, then `seq`. Store pickups with no usable stop coordinate use `retailer_locations` for that `retailer_id`. Stops are excluded when a coordinate is null, when it is the migration 0005 fallback point, or when `stops.coord_source = 'legacy_default'`. That column comes from `0020_stop_coord_source.sql`. `stops_have_coord_source()` checks `information_schema`, so the job still runs if 0020 is not applied yet and only the fallback point is excluded. `stops_excluded` records how many were left out.

Each of the combined, laundry-only, and retail-only routes starts and ends at the depot. Directions uses `mapbox/driving`, at most 25 coordinates per request, and the legs are summed. `NoRoute`, `NoSegment`, and any other Directions error mark the day `failed` with null meters. A zero is stored only when that route kind has no routable stops. `driver_id` is part of the primary key, so deleting a driver is `ON DELETE RESTRICT` (B-25). Drivers must be soft-deleted; a hard delete would be rejected rather than erase the measured miles.

Migration 0022 schedules `compute-route-distances-nightly` for 23:30 America/Los_Angeles. pg_cron runs in GMT and hosted Supabase does not let a migration set `cron.timezone`, so the job is registered at both 06:30 and 07:30 UTC. `route_distances_cron_tick` posts only when the Los Angeles hour is 23, and the HTTP timeout is 60 seconds. A missing Vault secret or a null WashHQ depot inserts `route_distance_job_runs` with status `failed` and raises `compute-route-distances-nightly failed: <reason>`. Create the secrets once (placeholders shown; use the real project URL and the service-role key):

```sql
select vault.create_secret('https://YOUR_PROJECT.supabase.co', 'project_url');
select vault.create_secret('YOUR_SERVICE_ROLE_KEY', 'route_distances_cron_key');
```

Rollback:

```sql
select cron.unschedule('compute-route-distances-nightly');
```

A manual call is the same empty POST:

```bash
curl -X POST "$SUPABASE_URL/functions/v1/compute-route-distances" \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{}'
```

Changing a `retailer_locations` row does not by itself mark a day stale. Run again with `force: true` after a store coordinate fix. The CO2 factor is unchanged: the 0006 assumption of 400 g per vehicle mile (US EPA, EPA-420-F-23-014, https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle).

## WashHQ bag count

```bash
curl -X POST "$SUPABASE_URL/functions/v1/stripe-record-bag-count" \
  -H "Content-Type: application/json" \
  -H "x-washhq-secret: $WASHHQ_FN_SECRET" \
  -d '{"orderId":"<orders.id>","bagCount":3}'
```

A signed-in user with `profiles.is_washhq = true` can call it with their JWT instead of the secret. The WashHQ desk in `apps/driver` does that after the bags are scanned in. With no Stripe key the screen keeps the count locally and says the card was not charged.

The client `src/lib/payments.ts` falls back to a simulated success when Stripe is not configured (`code: "not_configured"`) or the function is not deployed, so the app still schedules without keys.
