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

On hosted, apply `0013_stripe_charge_rejects`, then `0014_cart_checkout_attempt`. Deploy `stripe-charge-cart` only after 0014. The function that ships includes the build-6 compat path. `REQUIRE_CHECKOUT_ATTEMPT_ID` is read on each request. `1` or `true` requires `checkoutAttemptId`. `0`, `false`, or unset derives a key inside `claim_retail_checkout`. Any other value is logged and written to `private.backend_errors` (source `stripe-charge-cart`), so `check-backend-errors` raises until that row is acknowledged, and every request returns 500 `checkout_flag_invalid`. Do not deploy a function that returns 400 for a missing id while build 6 is still checking out.

A canceled PaymentIntent that was never linked is cleared only when `note_canceled_retail_payment` is given that `checkout_pi_attempt`. Before the edge rolls past it, the orphan PaymentIntent for that attempt is retrieved and canceled unless it already succeeded or is processing. A succeeded orphan is linked and the response is 409 `already_paid`. At attempt 3 the response is 409 `checkout_restart` (`This checkout was canceled. Start a new checkout.`), which retires the attempt id. A retry that loses the compare-and-swap can still get 500; the client sends one checkout at a time.

B-212 stays open until `REQUIRE_CHECKOUT_ATTEMPT_ID` is on and the compat path is removed. That removal date is 2027-02-01.

Roll back the function first. Then roll back 0014 if the new columns must go. Leave 0013 in place. `private.backend_errors` is shared with later migrations.

## Abandoned cart sweep (0018)

Deploy in this order: `0013`, then `0014`, then the cart function for build 7, then `0018`, then `stripe-sweep-abandoned-carts` with `verify_jwt = false` and `CART_SWEEP_SECRET`. Insert the `private.cart_sweep` row last. The cron command has no URL and no secret. The sweep uses the PaymentIntent `created` time and a 60-minute margin, not the order age. A `requires_action` PaymentIntent waits at least six hours (`CART_SWEEP_REQUIRES_ACTION_SECONDS` can only make that longer). `check-abandoned-cart-sweep` runs `check_abandoned_cart_sweep` every 5 minutes and raises when the heartbeat is stale, the pg_net call timed out, or the response was not 2xx.

```sql
insert into private.cart_sweep (id, function_url, secret)
values (
  1,
  'https://<project-ref>.supabase.co/functions/v1/stripe-sweep-abandoned-carts',
  '<CART_SWEEP_SECRET>'
);
```

Set the same secret as `CART_SWEEP_SECRET` on the function. A second run while the lease is held does nothing. A succeeded PaymentIntent is left alone, including one that succeeds between retrieve and cancel. The order is marked canceled only through `cancel_abandoned_retail_order`. An order with no PaymentIntent is canceled by that same RPC once it is older than 60 minutes. Unresolvable orders are parked on `next_sweep_at` so they do not block a newer one. An acknowledged unknown PaymentIntent stays acknowledged until its state changes.

A `payment_intent.succeeded` for a canceled retail order records a mismatch and refunds the charge in full. The Stripe idempotency key is `refund-canceled:<payment_intent_id>`, so a racing delivery refunds it once.
