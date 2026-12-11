# Backend

## Stripe webhook mismatches (0013)

`0013_stripe_charge_rejects` owns `private.backend_errors` and `public.record_backend_error`. Apply that migration before deploying `stripe-webhook`. If the migration is not there, the webhook returns HTTP 500 with `migration 0013_stripe_charge_rejects is not applied`.

A mismatch is `stripe_events.status = 'mismatch'`, not `processed`. Replay it with the service-role RPC, not a manual update:

```sql
select public.requeue_stripe_event('evt_...', 'operator name');
```

The function records the operator on an acknowledged `backend_errors` row and sets the event to `failed` so Stripe's next delivery can be claimed. See `qa/RUNBOOK.md`.

## Laundry payment signal

The app reads `orders.payment_status` on the order row (`orders.id`). The owner can select it. `orders_protect_payment` blocks authenticated and anon updates, including the owner, a driver, and WashHQ. `service_role` writes it.

Allowed values:

`unpaid`, `none`, `method_saved`, `charging`, `processing`, `authentication_required`, `payment_needed`, `charged`, `paid`, `failed`, `canceled`

A succeeded PaymentIntent writes `paid` from `finish_laundry_charge`, in the same transaction that clears `authentication_expires_at` and `sweep_leased_until`. `charged` remains allowed for rows settled before that. `orders.paid` is also true. A retryable decline stays `payment_needed`. Terminal `failed` and `canceled` are written by `apply_laundry_payment_signal`.

## Turning on laundry 3DS holds

There is one hosted project, `iqnmpvxgdwoixfxmqhba`, and it serves TestFlight.

1. Deploy the #35 migrations and functions with `LAUNDRY_3DS_HOLDS_ENABLED` unset. Unset is off, so a bank challenge stays `payment_needed`.
2. Ship the TestFlight build that contains #41.
3. On that TestFlight build, complete a device 3DS check with card `4000 0027 6000 3184`. Do not turn the flag on before that check passes. Then set the secret. `stripe-retry-laundry` and `stripe-record-bag-count` call `Deno.env.get("LAUNDRY_3DS_HOLDS_ENABLED")` on each request. Supabase serves a new secret to the next invocation without a function redeploy. With the flag on, an owner retry reconfirms the same PaymentIntent on-session (`off_session=false`, `use_stripe_sdk=true`, idempotency key `laundry-3ds-confirm:<pi_id>:<payment_attempt>`) so the app can call `handleNextAction`. It does not create a second PaymentIntent.

```bash
supabase secrets set LAUNDRY_3DS_HOLDS_ENABLED=true --project-ref iqnmpvxgdwoixfxmqhba
```

4. Rollback is unsetting the flag. Behavior returns to `payment_needed`. No function redeploy.

```bash
supabase secrets unset LAUNDRY_3DS_HOLDS_ENABLED --project-ref iqnmpvxgdwoixfxmqhba
```

Older TestFlight builds that do not contain #41 have no Verify your card banner. While the flag is on, those builds can land on `authentication_required` and show nothing for the hold.
