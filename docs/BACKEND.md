# Backend

## Stripe webhook mismatches (0013)

`0013_stripe_charge_rejects` owns `private.backend_errors` and `public.record_backend_error`. Apply that migration before deploying `stripe-webhook`. If the migration is not there, the webhook returns HTTP 500 with `migration 0013_stripe_charge_rejects is not applied`.

A mismatch is `stripe_events.status = 'mismatch'`, not `processed`. Replay it with the service-role RPC, not a manual update:

```sql
select public.requeue_stripe_event('evt_...', 'operator name');
```

The function records the operator on an acknowledged audit row and sets the event to `failed` so Stripe's next delivery can be claimed. It does not acknowledge the mismatch row. A settling replay does. See `qa/RUNBOOK.md`.
