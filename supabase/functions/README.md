# Edge Functions

| Function | Called by | Purpose |
|---|---|---|
| `stripe-setup-laundry` | consumer schedule flow | SetupIntent (`usage: off_session`) so the pickup can be charged later. Returns a PaymentSheet setup secret. `action: "confirm"` stores the payment method on the order after Stripe says the setup succeeded. |
| `stripe-record-bag-count` | WashHQ mode in the app | Records the real bag count and creates an off-session PaymentIntent for the server ladder. Does **not** mark the order paid. A decline sets `payment_needed`. |
| `email-problem-report` | database trigger on `claims`, then a retry every 5 minutes | Emails one customer report to `REPORT_EMAIL_TO` through Resend. The database signs the request and sends only the report's id. One report is one email, however often it is called. |
| `stripe-watch` | pg_cron every 10 minutes, or an admin | Copies down what Stripe says about payments that could be stuck. An admin can let go of a hold whose order is over. Never charges or refunds. See `docs/money-watch.md`. |
| `driver-check` | the app | An admin starts or re-reads a driver's Checkr check. An applicant gets the link to their own page on Checkr. |
| `checkr-webhook` | Checkr | A check moved. Verifies `X-Checkr-Signature`, asks Checkr for the status, and saves only that. |
| `compute-route-distances` | pg_cron at 23:30 in Los Angeles, or an admin | Measures each driver's day with Mapbox: the combined route, the laundry stops alone, and the store stops alone. Miles saved and CO2 come from it. Does nothing while `depots.washhq.is_placeholder` is true. WashHQ has a temporary Irvine location for driver routes and ETAs. Set the real one by updating that row and turning the flag off. |
| `optimize-driver-route` | admin | Sequences one driver-day with the routing package, stores per-stop ETAs and miles. Customer miles stay coming soon while WashHQ is a placeholder. |
| `rank-route-insertion` | admin, later on-demand dispatch | Ranks live routes by added minutes, on-time risk, and route efficiency. Returns disabled while `routing_insertion.enabled` is false. Creates no offer. |
| `replay-route-day` | admin | Replays the OC pilot fixture, a hosted service date, or stops an admin sends. Daily report of miles, stops/hour, on-time %, and miles saved versus naive `seq` order. Hosted pickups load the window stored on the order. Stops with no window stay out of on-time %. Does not write hosted data. |
| `route-sustainability` | admin | Plans each real driver route and the same stops as separate laundry and store trips. Stores miles saved and CO2. A date with no hosted stops is a gap. Fixture numbers are labeled fixture and are not stored. Customer miles and CO2 stay coming soon while WashHQ is a placeholder. |
| `quote-pickup-eta` | signed-in customer | Before checkout: coverage for the 21 pilot ZIPs, on-demand 8 AM–8 PM, closed dates, Mon–Fri scheduled windows, and a Mapbox pickup ETA. Minutes stay null unless Mapbox returned them. Creates no offer. The quote switch stays off. |
| `scan-ops-alerts` | admin | Detects late stops, a stuck driver, failed payments, and refund mismatches. Writes them to the admin Reports feed that `problem_reports()` returns. Automatic scanning stays off. Creates no offer. |
| `schedule-washhq-intake` | admin | Plans WashHQ intake against the 80-bag default and next-driving-day turnaround. A Friday pickup returns Monday. Returns due-back order for a driver plan. Does not write hosted data or create offers. |
| `simulate-capacity` | admin | Given order volume by ZIP and hour, or a hosted service date, returns drivers needed, hours needed, and the on-time rate. Fixture volume is labeled fixture. A date with no hosted orders is a gap. Writes nothing and creates no offer. |
| `plan-coroute` | admin | Batches same-day retail store pickups with laundry pickups, returns, and WashHQ hub runs. Store hours, pack-ready lead time, and the 5 PM cutoff apply. Off until `routing_coroute.enabled` is true. The fixture benchmark still answers while the switch is off. Does not persist or create offers. |
| `plan-capacity-route` | admin | Physical trunk capacity, store prep windows, perishable ceilings, split multi-store carts, head-home matching, and idle positioning. Off until `routing_capacity.enabled` is true. The fixture benchmark still answers while the switch is off. Does not persist or create offers. |
| `recover-route-disruptions` | admin | Re-dispatches remaining stops and refreshes ETAs after a driver goes offline, runs more than 15 minutes late, a store cancels, or a customer reschedules. Completed stops stay. Returns disabled while `routing_recovery.enabled` is not true. Creates no offer. |
| `score-unit-economics` | admin | Scores per-order margin, California Prop 22 engaged time and miles, and Orange County driver shift schedules from route outputs. Analytics only. `routing_unit_economics.enabled` defaults off. Creates no offer and writes nothing. |
| `notify-transactional` | admin, or a signed job | Push and email for order confirmed, driver en route, WashHQ check-in, return delivery, the 48-hour feedback check, and problem-report escalations. Off until `txn_notify` is on. Missing APNs or email keys dry-run. Problem-report mail stays in `email-problem-report`. |
| `routing-preflight` | admin | Checks that routing still plans when Mapbox is slow, rate-limited, or unavailable. Does not write hosted data. The live timeout switch `ROUTING_MAPBOX_FALLBACK` stays off. |
| `quote-density-window` | admin | Quotes ZIP supply/demand, green windows where a real driver is already nearby, and Prop 22-bounded discounts. `routing_density.enabled` and `ROUTING_DENSITY` default off. Creates no offer and writes nothing. |
| `founder-ops-digest` | admin | Founder KPIs and the daily digest from real rows. Returns disabled while `founder_ops.enabled` is false. Automatic generation stays off. |
| `retailer-ops` | admin or the store | Local OC retailer onboarding, CSV and barcode ingest, hours and holiday closures, automatic out-of-stock answers, and settlement statements. Off until `retailer_ops` is on. |
| `compare-solver-replay` | admin | Shadow-mode replay of candidate solver configs on OC demand days. Diffs on-time %, miles/order, Prop 22 net margin, and CO₂ saved. Writes nothing. `routing_solver_replay.enabled` defaults off. |
| `watch-dispatch` | admin | Detects stuck dispatches, silent GPS dropouts, and orphaned or stale payment holds. Structured alerts. Recovery stays off until `routing_dispatch_watchdog.enabled` and `auto_recover` are true. Hold recovery uses the existing settle-job-holds ops path. Does not change Stripe webhook handlers. |
| `record-carbon-telemetry` | admin | Plans each real driver-day against solo-trip counterfactuals and stores per-order, per-customer, and platform carbon telemetry. Customer RPCs `carbon_home()`, `carbon_for_user()`, `carbon_for_order()`, and `carbon_network()` return null miles while the switch is off or WashHQ is a placeholder. Fixture numbers are labeled fixture and are not stored. |
| `model-washhq-throughput` | admin | Models WashHQ intake queue depth and wash/dry/fold turnaround. Paces laundry pickups and returns scheduled or on-demand return windows. Off until `routing_washhq_throughput.enabled` is true. The fixture benchmark still answers while the switch is off. Does not persist or create offers. |
| `subscriptions-manager` | signed-in customer | Creates, pauses, resumes, and skips consumer laundry plans, redeems prepaid bag credits, and manages B2B accounts and locations. Off until `recurring_subscriptions.enabled` is true. |
| `subscriptions-scheduler` | cron or service role | Idempotent horizon generator for upcoming consumer and B2B pickup drafts, plus monthly B2B usage statements and Stripe invoice payloads. Off until `recurring_subscriptions.enabled` is true. |
| `settlements-payout` | admin, service role, or `x-settlements-secret` | Builds retailer and driver payout batches, Connect onboarding links, and dry-run or live Stripe transfers. Off until `settlements_engine.enabled` is true. |
| `settlements-reconcile` | admin, service role, or `x-settlements-secret` | Daily Stripe balance reconciliation, CSV/JSON payout statements, Orange County sales-tax liability, and 1099-NEC rollups. Off until `settlements_engine.enabled` is true. |
| `public-tracking` | anyone with a tracking token | Returns a sanitized live tracking view-model, then accepts a post-delivery rating, optional driver tip selection, and support escalation. Off until `public_tracking_links.enabled` is true. Never returns a customer phone, email, or street unless the token was issued with full address scope. |

Routing Matrix calls reuse a cached result for the same coordinates, stop after 25 calls in one request, and stop for the month at 100,000 elements. A missing `MAPBOX_SERVER_TOKEN`, a Mapbox failure, or either cap uses the fallback matrix. The token is not stored or logged. When `ROUTING_MAPBOX_FALLBACK` is `1` or `true`, a Mapbox call slower than 2500 ms, HTTP 429, or two consecutive failures also uses the fallback matrix.
| `stripe-retry-laundry` | consumer Update card, and pg_cron via pg_net | Retries a counted charge. A new card cancels the open PaymentIntent before creating another. `runDue: true` with `x-retry-secret` claims the 1h / 24h / 72h slots. |
| `stripe-webhook` | Stripe | Existing refund handlers stay. While `payment_lifecycle` is on, each `charge.refunded`, `refund.updated`, `refund.failed`, and `charge.refund.updated` is also recorded once per event id. The switch stays off. |
| `request-pickup` | consumer Pick up now | Makes the job and a card hold for exactly the price shown. The search for a driver starts only when Stripe says the money is held. |
| `cancel-pickup` | consumer Pick up now, and admin | Cancels before pickup. Keeps only the fee the customer agreed to. |
| `settle-job-holds` | the database, once a minute when needed | Gives back holds on pickups that ended. The body is signed with `JOB_HOLDS_SECRET`. |
| `reconcile-stale-holds` | the database, once a minute when needed | While `payment_guard` is on, cancels a card hold left on an abandoned or ended pickup or store order. The body is signed with `STALE_HOLDS_SECRET`. While the switch is off, it does nothing. |
| `stripe-charge-cart` | consumer cart | Creates the retail order and a PaymentIntent from `retail_products`. Client prices are ignored. `checkoutAttemptId` (UUID v4) is reused on every retry. A missing id is derived inside the claim (`drv:<sha256>`) unless `REQUIRE_CHECKOUT_ATTEMPT_ID` is `1` or `true`. The flag is read per request. `1` and `true` require the UUID. `0`, `false`, and unset derive a key. Any other value is logged, written to `private.backend_errors`, and the request is 500. The compat path is removed on 2027-02-01. A malformed id is always 400. |
| `stripe-sweep-abandoned-carts` | pg_cron | Cancels PaymentIntents on due `pending_payment` retail orders. Never-tried orders come first. Age is the PaymentIntent `created` time with a 60-minute margin; `requires_action` waits at least six hours. A succeeded PaymentIntent is left alone. An unknown PaymentIntent is canceled after 6 misses across 2 hours. The cron command stores no secret. |
| `stripe-charge-tip` | consumer rating | Off-session charge on the saved card. One tip per delivered, paid order. `tip_cents` is written from the PaymentIntent that succeeded. |
| `stripe-payment-methods` | consumer wallet | List, save, detach, or default a card. Detach and set-default retrieve the PaymentMethod and refuse it unless it is attached to the caller's Stripe customer. |
| `stripe-webhook` | Stripe | Signature-verified, then claims `event.id` in `stripe_events` before any order write. A duplicate processed id is a no-op. A handler failure releases the claim so Stripe can retry. A `payment_intent.succeeded` that does not match the order is written once to `private.backend_errors` and `stripe_events.status` becomes `mismatch`, not `processed`. The order stays unpaid. If that write fails, the event stays unprocessed and Stripe retries. A redelivery keeps that one row: the first mismatch detail stays, the latest detail is stored beside it, and the row reopens only while the delivery still holds the processing lease. A settled event is not reopened by a stale caller. Endpoint: `https://<ref>.supabase.co/functions/v1/stripe-webhook`. Marks laundry/cart paid, or records a tip, only when the PaymentIntent matches the row. Also saves a laundry card on `setup_intent.succeeded`. `charge.refunded`, `refund.updated`, `refund.failed`, and `charge.refund.updated` record Stripe's cumulative `amount_refunded` on the laundry, cart, or store order. |
| `send-push` | status trigger / ops | Push + inbox. Verifies `x-push-signature` with the Vault secret read through `public.push_dispatch_secret()` (0017). A title and body, or an event name, is enough. A `dedupeKey` claims `push_dispatches` so a retry does not send twice. During quiet hours the inbox row is written and only the device push waits until 7 AM PT. `DeviceNotRegistered` tokens are pruned, and the expo-router path goes in `data.url`. A missing APNs key is a no-op. |
| `comms-dispatcher` | the database, once a minute when needed | Sends queued customer milestones over APNs, SMS, and email. The body is signed with `COMMS_DISPATCH_SECRET`. Does nothing while `comms_engine` is off. Missing provider keys stay in dry-run. |
| `comms-webhook` | Twilio / Resend | Records delivery receipts, bounces, and opt-outs after checking the provider signature. |
| `delete-account` | consumer profile | Refuses while an order is active (`We'll finish returning your bags first`). Otherwise deletes the Stripe customer, revokes Sign in with Apple (stops if Apple can't be reached), deletes personal data and custody photos, anonymizes order and tax rows, then deletes the auth user. |
| `stripe-charge-bag` | nothing | Retired. Returns 410. Do not charge from a client bag count. |

`checkout_integrity` stays off. While it is off, checkout keeps the current price, promo, and idempotency paths. Turning `app_settings.checkout_integrity.enabled` on makes Postgres recompute the laundry ladder and the retail catalog before a claim, records one promo redemption per customer, and sends Stripe idempotency keys on laundry SetupIntent create and on a 3DS amount update.

`stripe-subscribe` and `stripe-portal` are not part of this app.

## Why a SetupIntent, not a 7-day authorization

The bag count happens at WashHQ after the route runs, and a pickup can be scheduled more than a week out. A manual-capture PaymentIntent expires in about 7 days and would hold an estimate that may be wrong. A SetupIntent saves the card with `usage: off_session` and does not expire. The tradeoff: funds are not held, so the later charge can be declined. `stripe-record-bag-count` leaves `payment_status = payment_needed` in that case. The bags still go back. `stripe-retry-laundry` retries after the customer updates the card, and on the schedule in `app_settings.laundry_payment`.

## Required secrets

```bash
supabase secrets set STRIPE_SECRET_KEY=sk_test_...
supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_...
supabase secrets set WASHHQ_FN_SECRET=...   # or set profiles.is_washhq for staff accounts
# send-push verifies x-push-signature with the Vault secret read through public.push_dispatch_secret() (0017).
supabase secrets set LAUNDRY_RETRY_SECRET=...  # same value as private.laundry_retry.secret. Not committed.
# Leave unset until build 7 ships the Verify your card banner. Default is off.
# supabase secrets set LAUNDRY_3DS_HOLDS_ENABLED=true
# Before delete-account. From Apple Developer > Keys, a key with Sign in with Apple turned on.
supabase secrets set APPLE_TEAM_ID=... APPLE_KEY_ID=... APPLE_PRIVATE_KEY="$(cat AuthKey_XXXX.p8)"
supabase secrets set REPORT_EMAIL_SECRET=...   # same value as Vault report_email_secret
supabase secrets set RESEND_API_KEY=... REPORT_EMAIL_TO=... REPORT_EMAIL_FROM=...   # who gets reports, and a verified sender
supabase secrets set CHECKR_API_KEY=... CHECKR_PACKAGE=...   # Checkr. Test server until CHECKR_LIVE=true. CHECKR_WEBHOOK_KEY only if the account's oldest key is a different one
# SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are injected automatically.
# Routing Matrix/Directions. Name only; the value is never committed.
# supabase secrets set MAPBOX_SERVER_TOKEN=...
# Leave unset. Live Mapbox timeout and circuit stay off until this is 1 or true.
# supabase secrets set ROUTING_MAPBOX_FALLBACK=true
# Leave unset. Density quotes and window nudges stay off until this is 1 or true,
# or until app_settings.routing_density.enabled is true. A missing settings row is off.
# supabase secrets set ROUTING_DENSITY=true
# Cron caller for subscriptions-scheduler. The function also accepts the service role.
# supabase secrets set SUBSCRIPTIONS_SCHEDULER_SECRET=...
```

Schema changes are not applied by `functions deploy`. Hosted schema changes go through `scripts/apply_migs.py`, which records a sha256 for each file from 0013 on. `supabase db push`, the SQL editor, and the Management API SQL endpoint skip that record. See the hosted apply runbook in `docs/BACKEND.md`.

Stripe's webhook endpoint is `https://<ref>.supabase.co/functions/v1/stripe-webhook` (events: `payment_intent.succeeded`, `setup_intent.succeeded`, `charge.refunded`, `refund.updated`, `refund.failed`, `charge.refund.updated`). The older `*.functions.supabase.co` host is not the one this project uses.

There are no Stripe Price IDs to create. Laundry amounts are computed in code. Marketplace amounts come from `retail_products`.

## Deploy

Deploy from a commit that contains the migrations already applied to the target. `send-push` has its own order: Vault secret, then 0017, then this function, inside 5 minutes (`docs/BACKEND.md`, "Before 0017"). Leave it out of a deploy that happens before 0017.

```bash
supabase functions deploy stripe-setup-laundry stripe-record-bag-count stripe-retry-laundry stripe-charge-cart stripe-charge-tip stripe-payment-methods stripe-webhook stripe-sweep-abandoned-carts send-push send-backend-alert delete-account compute-route-distances email-problem-report driver-check checkr-webhook request-pickup cancel-pickup settle-job-holds reconcile-stale-holds stripe-watch
```

Apply migration `0013_stripe_charge_rejects` before deploying this `stripe-webhook`. Until that function is deployed, a mismatch is still acknowledged the old way. After it is deployed, `check-backend-errors` runs every 5 minutes and raises while `private.backend_errors.acknowledged_at` is null. Set `acknowledged_at` in the SQL editor once the PaymentIntent is refunded or reconciled. The cron command stores no secrets.

`config.toml` sets `import_map = "./functions/deno.json"` on every function. That path is relative to `supabase/config.toml`. CLI 2.72.7 keeps a configured import map ahead of a per-function `deno.json`, and because this map is not inside the function directory it passes `--import-map` to the bundler. A plain `supabase functions deploy <name>` therefore uses the map without the flag.

Verified locally without uploading: `deno bundle --import-map supabase/functions/deno.json` (the flag the CLI adds) bundled `stripe-webhook`, `stripe-retry-laundry`, `stripe-record-bag-count`, `stripe-charge-tip`, and `delete-account` with `node_modules` absent. `supabase functions deploy` itself stops first on this machine because there is no access token, and `functions serve` stops because Docker is not running. Neither was given credentials.

`config.toml` sets `verify_jwt = false` for `stripe-webhook`, `send-push`, `stripe-record-bag-count`, `stripe-retry-laundry`, `stripe-sweep-abandoned-carts`, and `send-backend-alert`. Those functions authenticate themselves (Stripe signature, `x-push-signature` checked against the Vault secret from `public.push_dispatch_secret()` (0017), `x-washhq-secret` or an `is_washhq` user, `x-retry-secret`, or `x-sweep-secret` checked against `CART_SWEEP_SECRET`). `send-push` does not run until `PUSH_FN_SECRET` is set. The sweep does not run until `CART_SWEEP_SECRET` is set. Redeploy `stripe-webhook` before inserting the `private.cart_sweep` row. The restricted key needs `refunds:write`; a refund call without it writes `stripe key is missing refunds:write`. After the refund re-fetch fix in migration 0032 is merged, and only with Thomas's OK, add `refund.failed`, `refund.updated`, and `charge.refund.updated` to the test and live Stripe webhook endpoints. Do not add those events before that fix is merged.

## WashHQ bag count

```bash
curl -X POST "$SUPABASE_URL/functions/v1/stripe-record-bag-count" \
  -H "Content-Type: application/json" \
  -H "x-washhq-secret: $WASHHQ_FN_SECRET" \
  -d '{"orderId":"<orders.id>","bagCount":3}'
```

A signed-in user with `profiles.is_washhq = true` can call it with their JWT instead of the secret. WashHQ mode does that after the bags are scanned in. With no Stripe key the screen keeps the count locally and says the card was not charged.

Without Stripe keys, the functions answer `code: "not_configured"` and nothing is charged. The app never pretends a payment worked.
