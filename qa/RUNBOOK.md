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

That sets the event to `failed`, so the next delivery can claim it, and writes an acknowledged audit row with the operator's name. An acknowledged audit row does not trip `check-backend-errors`. If the charge now matches, the webhook settles the order and marks the event `processed`. If it still does not match, the same error row is kept and the event returns to `mismatch`.

`check-backend-errors` raises while any `private.backend_errors` row has `acknowledged_at` null. Set `acknowledged_at` after the PaymentIntent is refunded or reconciled.

## 0016 laundry payment ledger

Apply 0013, then `0016_laundry_payment_ledger.sql`, then deploy these functions in the same release, immediately after the migration:

- `stripe-record-bag-count`
- `stripe-retry-laundry`
- `stripe-webhook`

The new retry caller passes `p_caller = 'commit-after-attempt'` and then calls `commit_laundry_retry_attempt`. The previous `claim_due_laundry_retry()` call, with no caller, raises `P0001` and does not take the lease. That is intentional. An edge-only rollback is blocked: the old `stripe-retry-laundry` against this migration stops retries instead of charging, and the counter does not advance. Roll the migration and those three functions back together, or leave both on the new version.

`private.backend_errors` and `record_backend_error` belong to migration 0013. 0016 and 0017 do not create, replace, or drop them.

## 0019 laundry charge follow-ups

Apply `0019_laundry_charge_followups.sql` after 0016 and 0017, then deploy `stripe-record-bag-count` and `stripe-retry-laundry` in the same release. The sweep cron posts `sweepStuck` to the retry function that is already in `private.laundry_retry`. An edge-only rollback is blocked: the old function ignores that body and the new `authentication_required` state is unused. Roll the migration and those two functions back together.
