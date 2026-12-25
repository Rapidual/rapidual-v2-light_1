# Hosted end-to-end checks

`node --experimental-strip-types e2e/laundry-3ds-flag.mjs` checks both `LAUNDRY_3DS_HOLDS_ENABLED` states without Stripe. The flag defaults off (`payment_needed`, the PaymentIntent may be canceled). `true` keeps the open 3DS PaymentIntent and does not create a second one on a double tap or a `cardUpdated` retry. CI runs this even when the hosted secrets are missing.

`node e2e/run.mjs` signs up a throwaway member on the hosted Supabase project, saves a Stripe test card, charges the bag-count ladder, and checks the tamper and cart guards. It prints `e2e summary: N passed, M failed` and exits non-zero when anything fails. Cleanup runs in a `finally` block: refund or cancel the test PaymentIntents, delete the Stripe test customer, and delete the auth user so orders cascade.

The two flows share one in-memory session. They do not read or write a user file under a secrets directory.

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

## Abandoned cart and canceled-order refunds

These do not call Stripe. `node e2e/pr36-sweep.mjs` checks the batch budget (24 orders, 6 at a time, under 30 seconds), the six-miss / two-hour unknown-PaymentIntent rule, `charge_already_refunded`, and a restricted key missing `refunds:write`. pgTAP `supabase/tests/0018_sweep_abandoned_carts.sql` and `supabase/tests/0018_sweep_followups.sql` check the health-check cases (transport error, 401, missing response, timeout, a 200, and an in-flight request beside an older 200), the unknown-PaymentIntent cancel, and the refund ack note.

The restricted key needs `refunds:write`. Deploy `stripe-webhook` again before inserting `private.cart_sweep`. A permission error on a refund writes `stripe key is missing refunds:write`.

## CI

`.github/workflows/ci.yml` job `e2e` runs this on pull requests and on the nightly schedule (`15 7 * * *` UTC). When a secret is absent the job succeeds and writes a notice. It does not print secret values.
