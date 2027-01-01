# Apply

The full sequence, gates, and evidence list are in `docs/BACKEND.md`, "Hosted apply runbook". This page is the 0017 step only.

The hosted ledger ends at 0012. 0013, 0014, 0015, and 0016 are applied first, in that order. 0017 follows with the steps below, then 0018. 0025 and later are a separate apply.

## Before 0017

`send-push` verifies `x-push-signature` with the Vault secret it reads through `public.push_dispatch_secret()`, which `0017_push_outbox.sql` creates. Nothing reads `PUSH_DISPATCH`. Do these in order. Steps 2 through 4 finish within 5 minutes: `0017` dead-letters a 4xx at once (`408` and `429` stay retryable), so a push that has not yet received a 4xx stays recoverable.

`scripts/apply_migs.py` refuses 0017 when `vault.secrets` has no row named `push_dispatch_secret`. The check is `count(*)` by name. It does not read the secret. `postgres` can execute `vault.create_secret` and cannot insert into `vault.secrets`.

1. Create `push_dispatch_secret` from a fresh random value. The shell does not expand the value; psql reads the file into `\set`. Do not echo it. Shred the file when the call returns.

```bash
secret_file=$(mktemp)
chmod 600 "$secret_file"
openssl rand -hex 32 > "$secret_file"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q >/dev/null <<SQL
\set v \`cat "$secret_file"\`
select vault.create_secret(:'v', 'push_dispatch_secret');
SQL
shred -u "$secret_file"
```

Confirm the name, and nothing else:

```sql
select count(*) from vault.secrets where name = 'push_dispatch_secret';
```

The count is 1.

2. Apply 0017 through the applier. A WARNING rolls that file's transaction back.

```bash
python3 scripts/apply_migs.py --fail-on-warning --to 0017
```

3. Deploy `send-push` from a commit that contains #28, the new `send-push` and `0017`. Do not deploy that function from #36, `main`, or `release/build-6`.

4. A signed probe with an empty body returns 400 by design. Send a real push to the smoke consumer account. Before and after, count 2xx status codes only:

```sql
select count(*) from net._http_response where status_code >= 200 and status_code < 300;
```

The count rises. Do not select the body, the headers, or the secret.
# Payments runbook

## Deploy order for migration 0013

Apply `0013_stripe_charge_rejects` before deploying the `stripe-webhook` function. The function calls `record_stripe_mismatch`. If that function or `private.backend_errors` is missing, the webhook returns HTTP 500 and the body says `migration 0013_stripe_charge_rejects is not applied`. Stripe retries. Do not deploy the function first.

0016 and 0017 require 0013. They do not create `private.backend_errors` or `record_backend_error`. Applying either without 0013 raises and stops.

## Replaying a mismatch

A refused `payment_intent.succeeded` leaves `stripe_events.status = 'mismatch'` and one `private.backend_errors` row. The order stays unpaid. Do not update `stripe_events` by hand.

After the order row is corrected, ask Stripe to deliver the same event again only after requeueing it as the service role:

```sql
select public.requeue_stripe_event('evt_...', 'operator name');
```

That sets the event to `failed`, so the next delivery can claim it, and writes an acknowledged audit row with the operator's name. The audit row does not trip `check-backend-errors`. Requeue does not acknowledge the mismatch row. The row stays open until a replay settles the event, which sets `acknowledged_at`. If the replay mismatches again, `record_stripe_mismatch` clears `acknowledged_at` and bumps `seen_count` and `last_seen`. If Stripe never redelivers, the row stays open and `check-backend-errors` keeps firing.

`check-backend-errors` raises while any `private.backend_errors` row has `acknowledged_at` null. Before setting `acknowledged_at` on a canceled-order refund, open that refund in Stripe and confirm its status. A refund whose status is `succeeded` acks the mismatch itself, with `ack_note` `auto: refund succeeded <re_id>`, and the row stays as the audit trail. `pending` and `failed` stay open. `failed` also writes one `canceled retail refund failed` row.

## Deploy order for cart checkout (0014)

On hosted, apply `0013_stripe_charge_rejects`, then `0014_cart_checkout_attempt`. Deploy `stripe-charge-cart` only after 0014. The function that ships includes the build-6 compat path. `REQUIRE_CHECKOUT_ATTEMPT_ID` is read on each request. `1` or `true` requires `checkoutAttemptId`. `0`, `false`, or unset derives a key inside `claim_retail_checkout`. Any other value is logged and written to `private.backend_errors` (source `stripe-charge-cart`), so `check-backend-errors` raises until that row is acknowledged, and every request returns 500 `checkout_flag_invalid`. Do not deploy a function that returns 400 for a missing id while build 6 is still checking out.

A canceled PaymentIntent that was never linked is cleared only when `note_canceled_retail_payment` is given that `checkout_pi_attempt`. Before the edge rolls past it, the orphan PaymentIntent for that attempt is retrieved and canceled unless it already succeeded or is processing. A succeeded orphan is linked and the response is 409 `already_paid`. At attempt 3 the response is 409 `checkout_restart` (`This checkout was canceled. Start a new checkout.`), which retires the attempt id. A retry that loses the compare-and-swap can still get 500; the client sends one checkout at a time.

B-212 stays open until `REQUIRE_CHECKOUT_ATTEMPT_ID` is on and the compat path is removed. That removal date is 2027-02-01.

Roll back the function first. Then roll back 0014 if the new columns must go. Leave 0013 in place. `private.backend_errors` is shared with later migrations.

## Abandoned cart sweep (0018)

Deploy in this order: `0013`, then `0014`, then the cart function for build 7, then `0018`, then `stripe-sweep-abandoned-carts` with `verify_jwt = false` and `CART_SWEEP_SECRET`, then redeploy `stripe-webhook`, then insert the `private.cart_sweep` row. The webhook redeploy has to land before that config row, so a canceled order can be refunded before the sweep starts. The cron command has no URL and no secret. The Stripe restricted key needs `refunds:write`. A refund call that comes back as a permission error writes one `stripe key is missing refunds:write` row and the webhook returns 500.

The sweep uses the PaymentIntent `created` time and a 60-minute margin, not the order age. A `requires_action` PaymentIntent waits at least six hours (`CART_SWEEP_REQUIRES_ACTION_SECONDS` can only make that longer). Never-tried orders are listed before retries. One pass lists at most 24, with 6 Stripe calls in flight, inside a 30 second pg_net timeout. An unknown PaymentIntent (`resource_missing`) is canceled through `abandon_unknown_sweep_order` after 6 consecutive `resource_missing` misses on `unknown_miss_count` that span at least 2 hours, and that writes one info row. `sweep_attempts` counts transient parks (Stripe 5xx, timeouts) and does not count toward that give-up. `clear_unknown_sweep_streak` resets `unknown_miss_count`. A pass skips every give-up when the Stripe account probe fails, or when more than half of at least two retrieves in that pass are `resource_missing`. One order in the pass never reaches that floor, so a single `resource_missing` does not trip the breaker. The probe is `balance.retrieve`. A restricted key without `balance:read` fails it, and give-ups stay off until the key can read the balance. A key from a different Stripe account still passes that probe, because the balance call succeeds for any account the key belongs to. Set `STRIPE_ACCOUNT_ID` to the connected account id (`acct_...`) to reject a key for another account. While an `abandoned cart sweep skipped give-up` row is still open, later skipped passes do not write another one. The unknown-PaymentIntent alerts stay open. No charge can exist for a PaymentIntent Stripe does not have.

`sweep-abandoned-carts` runs at minute 0, 5, 10, and so on. `check-abandoned-cart-sweep` runs at minute 2, 7, 12, and so on (`2-59/5`). It judges the newest request that is older than the 30 second timeout plus 15 seconds of slack. It raises when that request has a transport `error_msg`, timed out, returned a non-2xx status, or has no response row. It also raises when no sweep request was posted in the last 10 minutes. A request that is still in flight does not hide an older answer. No `private.cart_sweep` row means the check stays quiet, so a forgotten insert does not page.

```sql
insert into private.cart_sweep (id, function_url, secret)
values (
  1,
  'https://<project-ref>.supabase.co/functions/v1/stripe-sweep-abandoned-carts',
  '<CART_SWEEP_SECRET>'
);
```

Set the same secret as `CART_SWEEP_SECRET` on the function. A second run while the lease is held does nothing. A succeeded PaymentIntent is left alone, including one that succeeds between retrieve and cancel. The order is marked canceled only through `cancel_abandoned_retail_order`. An order with no PaymentIntent is canceled by that same RPC once it is older than 60 minutes. Unresolvable orders are parked on `next_sweep_at` so they do not block a newer one. An acknowledged unknown PaymentIntent stays acknowledged until its state changes.

A `payment_intent.succeeded` for a canceled retail order records a mismatch and refunds the charge in full. The Stripe idempotency key is `refund-canceled:<payment_intent_id>`, so a racing delivery refunds it once. The refund is created with metadata `rapidual_auto_refund=canceled-order`. The mismatch row stores `refund_status` (`pending`, `succeeded`, or `failed`) and that refund id. `refund.failed`, `refund.updated`, and `charge.refund.updated` are signature-verified and idempotent on the Stripe event id. Each one re-fetches the refund with `refunds.retrieve` and acts on that current status, not the event snapshot. A failed retrieve records an error and returns non-2xx so Stripe retries, and it does not ack anything. The ack is limited to the auto-refund rows for that refund id. It happens only when the retrieved refund succeeded and its amount equals the captured amount. A failed or canceled refund reopens those rows and clears a stale `auto: refund succeeded` note. A human `ack_note` is kept on `human_ack_note` and is not replaced. A laundry or tip failure is stored with that kind. `charge_already_refunded`, or a refund that already exists for the PaymentIntent, uses that refund's status and returns 200. Check the refund in Stripe before acking a row by hand.

After this refund fix is merged, and only then, add `refund.failed`, `refund.updated`, and `charge.refund.updated` to the Stripe webhook endpoint for both test and live. That change needs Thomas's OK. Do not subscribe those events before the fix is merged: the endpoint today sends only `payment_intent.succeeded` and `setup_intent.succeeded`, and subscribing earlier would deliver the events this fix refuses to trust from the payload.
`check-backend-errors` raises while any `private.backend_errors` row has `acknowledged_at` null. Set `acknowledged_at` after the PaymentIntent is refunded or reconciled.
`check-backend-errors` raises while any `private.backend_errors` row has `acknowledged_at` null. A replay that settles the event acknowledges the mismatch row. Set `acknowledged_at` by hand only after the PaymentIntent is refunded or reconciled and no replay is coming.

## 0016 laundry payment ledger

Apply 0013, then `0016_laundry_payment_ledger.sql`, then deploy these functions in the same release, immediately after the migration:

- `stripe-record-bag-count`
- `stripe-retry-laundry`
- `stripe-webhook`

The new retry caller passes `p_caller = 'commit-after-attempt'` and then calls `commit_laundry_retry_attempt`. The previous `claim_due_laundry_retry()` call, with no caller, raises `P0001` and does not take the lease. That is intentional. An edge-only rollback is blocked: the old `stripe-retry-laundry` against this migration stops retries instead of charging, and the counter does not advance. Roll the migration and those three functions back together, or leave both on the new version.

`private.backend_errors` and `record_backend_error` belong to migration 0013. 0016 and 0017 do not create, replace, or drop them.

## 0025 laundry charge follow-ups

Apply `0025_laundry_charge_followups.sql` after 0016 and 0017, then deploy `stripe-record-bag-count` and `stripe-retry-laundry` in the same release. The sweep cron posts `sweepStuck` to the retry function that is already in `private.laundry_retry`. An edge-only rollback is blocked: the old function ignores that body and the new `authentication_required` state is unused. Roll the migration and those two functions back together.

Do not add an `orders.client_secret` column. The owning customer's `stripe-retry-laundry` call is the only response that includes `clientSecret`. The caller must be that order's user. `stripe-record-bag-count` is WashHQ and does not return a client secret. Saving a card does not change `authentication_required` to `method_saved`. When the PaymentIntent succeeds, `finish_laundry_charge` sets the order to `charged` and clears `authentication_expires_at` and `sweep_leased_until`. The webhook and the retry success path both call it. A second tap, including `cardUpdated: true`, does not create another PaymentIntent and does not cancel one that is still `requires_action` inside the hold window.

3DS holds stay off for customers who are not on the allowlist until the TestFlight build that contains #41 is what testers are running. The hosted project is `iqnmpvxgdwoixfxmqhba`. Deploy #35 only after 0013 through 0024 are applied in order. Leave `LAUNDRY_3DS_HOLDS_ENABLED` unset and set `LAUNDRY_3DS_HOLDS_ALLOWLIST` to the test user ids. The decision uses the order's `user_id`. The flag is strict: `true` is on for everyone, `false` is off for everyone including the allowlist, unset or empty is the allowlist only, and any other value is off for everyone plus one `laundry-3ds-flag` error row. `1`, `on`, and `yes` are not `true`. Blank allowlist tokens are ignored. A non-UUID token enables nobody and keeps one open `laundry-3ds-allowlist` row, refreshing `last_seen` on the next request. The functions read both secrets with `Deno.env.get` on each request, so setting or unsetting them does not need a function redeploy. Older TestFlight builds without #41 have no banner for `authentication_required`. These rules land before the global flag is set to `true`. Turn the global flag on only after the device check passes:

```bash
supabase secrets set LAUNDRY_3DS_HOLDS_ENABLED=true
```

Then redeploy `stripe-record-bag-count` and `stripe-retry-laundry`. With the flag on, `authentication_required` and `requires_action` keep that PaymentIntent, and every response with that code includes `clientSecret`.

Rollback runs the previous #35 functions back before it rolls back `0030_backend_info_rows`. The current functions call `record_backend_info`, so dropping that function first leaves them unable to record a failed challenge. Drop `0035_open_backend_error` only after the functions that call `record_open_backend_error` are already the previous build.
