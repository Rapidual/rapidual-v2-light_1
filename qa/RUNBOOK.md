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

`check-backend-errors` raises while any `private.backend_errors` row has `acknowledged_at` null. A replay that settles the event acknowledges the mismatch row. Set `acknowledged_at` by hand only after the PaymentIntent is refunded or reconciled and no replay is coming.

## 0016 laundry payment ledger

Apply 0013, then `0016_laundry_payment_ledger.sql`, then deploy these functions in the same release, immediately after the migration:

- `stripe-record-bag-count`
- `stripe-retry-laundry`
- `stripe-webhook`

The new retry caller passes `p_caller = 'commit-after-attempt'` and then calls `commit_laundry_retry_attempt`. The previous `claim_due_laundry_retry()` call, with no caller, raises `P0001` and does not take the lease. That is intentional. An edge-only rollback is blocked: the old `stripe-retry-laundry` against this migration stops retries instead of charging, and the counter does not advance. Roll the migration and those three functions back together, or leave both on the new version.

`private.backend_errors` and `record_backend_error` belong to migration 0013. 0016 does not create, replace, or drop them.
