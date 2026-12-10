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

## Deploy order for cart checkout (0014)

On hosted, apply `0013_stripe_charge_rejects`, then `0014_cart_checkout_attempt`. Deploy `stripe-charge-cart` only after 0014. The function that ships includes the build-6 compat path. `REQUIRE_CHECKOUT_ATTEMPT_ID` is read on each request. `1` or `true` requires `checkoutAttemptId`. `0`, `false`, or unset derives a key inside `claim_retail_checkout`. Any other value is logged at startup and every request returns 500 `checkout_flag_invalid`. Do not deploy a function that returns 400 for a missing id while build 6 is still checking out.

B-212 stays open until `REQUIRE_CHECKOUT_ATTEMPT_ID` is on and the compat path is removed. That removal date is 2027-02-01.

Roll back the function first. Then roll back 0014 if the new columns must go. Leave 0013 in place. `private.backend_errors` is shared with later migrations.
