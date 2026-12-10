# Payments runbook

## Deploy order for migration 0013

Apply `0013_stripe_charge_rejects` before deploying the `stripe-webhook` function. The function calls `record_stripe_mismatch`. If that function or `private.backend_errors` is missing, the webhook returns HTTP 500 and the body says `migration 0013_stripe_charge_rejects is not applied`. Stripe retries. Do not deploy the function first.

## Replaying a mismatch

A refused `payment_intent.succeeded` leaves `stripe_events.status = 'mismatch'` and one `private.backend_errors` row. The order stays unpaid. Do not update `stripe_events` by hand.

After the order row is corrected, ask Stripe to deliver the same event again only after requeueing it as the service role:

```sql
select public.requeue_stripe_event('evt_...', 'operator name');
```

That sets the event to `failed`, so the next delivery can claim it, and writes an acknowledged audit row with the operator's name. An acknowledged audit row does not trip `check-backend-errors`. If the charge now matches, the webhook settles the order and marks the event `processed`. If it still does not match, the same error row is kept and the event returns to `mismatch`.

`check-backend-errors` raises while any `private.backend_errors` row has `acknowledged_at` null. Set `acknowledged_at` after the PaymentIntent is refunded or reconciled.
