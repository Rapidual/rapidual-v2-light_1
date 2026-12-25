# Hosted end-to-end checks

`node --experimental-strip-types e2e/laundry-3ds-flag.mjs` checks both `LAUNDRY_3DS_HOLDS_ENABLED` states without Stripe. The flag defaults off (`payment_needed`, the PaymentIntent may be canceled). `true` keeps the open 3DS PaymentIntent and does not create a second one on a double tap or a `cardUpdated` retry. CI runs this even when the hosted secrets are missing.

`node e2e/run.mjs` runs the hosted flows on a test Supabase project and Stripe TEST mode:

1. Charge path: a throwaway member books a pickup, saves a Stripe test card, and WashHQ's bag count charges the ladder. Tamper and cart guards run on that same session.
2. Order lifecycle: order, driver pickup, WashHQ wash, return, pay, bag-count refund, and retries that must not charge or refund twice.
3. Account deletion, then cleanup in a `finally` block: refund or cancel the test PaymentIntents, delete the Stripe test customers, and delete the auth users so orders cascade.

It prints `e2e summary: N passed, M failed` and exits non-zero when anything fails. The flows keep state in memory. They do not read or write a user file under a secrets directory.

Staff roles (`is_driver`, `is_washhq`, `is_admin`) are set on throwaway users with the service role. Feature switches stay as they are on the project. On-demand pickup is not used.

## A driver's day

`drive-flow.mjs` runs a driver's whole day on this machine only: stops, going online, accepting, a store order, laundry, WashHQ, the return, an offer for a group of stops, and earnings. It turns on `drive_routing` and turns it off again, so it never runs on the hosted project. With the routing engine's functions in the branch, the day runs on its order and arrival times. Without them, it checks that the route still works.

## Environment

All of these are required. The script exits before any network call when one is missing, and it refuses to run unless `STRIPE_SECRET_KEY` starts with `sk_test_`.

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `STRIPE_SECRET_KEY`
- `WASHHQ_FN_SECRET`

```bash
pnpm e2e
```

Results are written to `e2e-results/` (gitignored): `summary.md` and `results.json`. Logs redact the key values, JWTs, and Stripe client secrets.

`payment_intent.succeeded` may keep `pending_webhooks` at 3 because the Stripe test account has other endpoints left on. The script asserts the order is paid. It does not assert `pending_webhooks == 0`.

A client PATCH of `paid`, `amount_cents`, `payment_status`, or `stripe_payment_intent_id` returns 200 and the database value stays unchanged.

## Order lifecycle

The lifecycle books the next open pickup window for an Irvine pilot address (`available_pickup_days`), so closed days and route weekdays stay in force. The driver scans and completes the pickup stop. WashHQ moves bags through the plant, counts them, and the saved card is charged. Retrying the count and `stripe-retry-laundry` returns `alreadyCharged` and does not create a second PaymentIntent. After wash and return, the customer reports two bags instead of three. An admin `resolve-bag-count` refunds 500 cents. Calling it again returns the same amount and Stripe still has one refund of that amount. Recording `charge.refunded` on the order is a separate webhook change and is not part of this check.

## Abandoned cart and canceled-order refunds

These do not call Stripe. `node e2e/pr36-sweep.mjs` checks the batch budget (24 orders, 6 at a time, under 30 seconds), the six-miss / two-hour unknown-PaymentIntent rule, `charge_already_refunded`, and a restricted key missing `refunds:write`. pgTAP `supabase/tests/0018_sweep_abandoned_carts.sql` and `supabase/tests/0018_sweep_followups.sql` check the health-check cases (transport error, 401, missing response, timeout, a 200, and an in-flight request beside an older 200), the unknown-PaymentIntent cancel, and the refund ack note.

The restricted key needs `refunds:write`. Deploy `stripe-webhook` again before inserting `private.cart_sweep`. A permission error on a refund writes `stripe key is missing refunds:write`.

## CI

`.github/workflows/ci.yml` job `e2e` runs this on pull requests and on the nightly schedule (`15 7 * * *` UTC). When a secret is absent the job succeeds and writes a notice. It does not print secret values.

Required GitHub Actions secret names:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `STRIPE_SECRET_KEY`
- `WASHHQ_FN_SECRET`
