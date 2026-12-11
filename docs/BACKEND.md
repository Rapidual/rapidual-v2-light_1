# Backend

## Stripe webhook mismatches (0013)

`0013_stripe_charge_rejects` owns `private.backend_errors` and `public.record_backend_error`. Apply that migration before deploying `stripe-webhook`. If the migration is not there, the webhook returns HTTP 500 with `migration 0013_stripe_charge_rejects is not applied`.

A mismatch is `stripe_events.status = 'mismatch'`, not `processed`. Replay it with the service-role RPC, not a manual update:

```sql
select public.requeue_stripe_event('evt_...', 'operator name');
```

The function records the operator on an acknowledged `backend_errors` row and sets the event to `failed` so Stripe's next delivery can be claimed. See `qa/RUNBOOK.md`.

## Cart checkout compat path (0014)

`REQUIRE_CHECKOUT_ATTEMPT_ID` is read on every request. `1` or `true` requires a client UUID. `0`, `false`, or unset derives `drv:<sha256>`. Any other value is logged, written to `private.backend_errors`, and checkout returns 500. The derived path is removed on 2027-02-01.

## Abandoned cart sweep breaker

The give-up breaker does not trip on a one-order pass. It needs at least two retrieves, and more than half of them `resource_missing`, or a failed account probe. The probe calls `balance.retrieve`. A key without `balance:read` fails that call and give-ups stay disabled. A key from another Stripe account passes the probe, because the call succeeds for that account. Set `STRIPE_ACCOUNT_ID` to the expected `acct_...` id so a key for a different account fails the probe. A skipped pass writes one open `abandoned cart sweep skipped give-up` row; further skips do not add another while that row is open.
