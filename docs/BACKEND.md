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

Deploy #35 only after migrations 0013 through 0024 are applied, in order. `0027` is #45's requeue migration and is not this change. The acknowledged info-row writer is `0030_backend_info_rows`. `0019` and `0023` are retired. These flag rules land before `LAUNDRY_3DS_HOLDS_ENABLED` is ever set to `true`. Set `LAUNDRY_3DS_HOLDS_ALLOWLIST` to the comma-separated auth user ids for the device test. The functions read both values with `Deno.env.get` on each request and decide from the order's `user_id`. Nothing the client sends selects the path.

`LAUNDRY_3DS_HOLDS_ENABLED` is parsed strictly:

| Value | Holds |
| --- | --- |
| `true` | On for every customer |
| `false` | Kill switch. Off for every customer, including the allowlist |
| Unset or empty | Allowlist only |
| Any other value, including `1`, `on`, and `yes` | Off for every customer, and one `laundry-3ds-flag` error row |

Whitespace around the flag is ignored. `TRUE` is not `true`. The allowlist ignores blank tokens, so a trailing comma or a doubled comma is valid. A token that is not a user id fails closed for every customer, including when the flag is `true`, and writes at most one open `laundry-3ds-allowlist` row. A repeat refreshes `last_seen` instead of inserting another row.

Rollback deploys the previous laundry functions before it drops `0030_backend_info_rows`. Those functions call `record_backend_info`. Drop `0035_open_backend_error` only after the functions that call `record_open_backend_error` are gone.

1. Deploy the #35 migrations and functions with the global flag unset and the allowlist set to the test ids.
2. Ship the TestFlight build that contains #41.
3. On that TestFlight build, complete a device 3DS check with card `4000 0027 6000 3184` while signed in as an allowlisted user. Do not set the global flag before that check passes. With the customer allowlisted, an owner retry reconfirms the same PaymentIntent on-session (`off_session=false`, `use_stripe_sdk=true`, idempotency key `laundry-3ds-confirm:<pi_id>:<claim_nonce>`) so the app can call `handleNextAction`. It does not create a second PaymentIntent.

```bash
supabase secrets set LAUNDRY_3DS_HOLDS_ALLOWLIST=<test-user-uuid> --project-ref iqnmpvxgdwoixfxmqhba
```

4. After the device check passes, the global flag turns holds on for every customer. A function redeploy is not required.

```bash
supabase secrets set LAUNDRY_3DS_HOLDS_ENABLED=true --project-ref iqnmpvxgdwoixfxmqhba
```

5. Rollback is unsetting the flag and clearing the allowlist. Behavior returns to `payment_needed`. No function redeploy.

```bash
supabase secrets unset LAUNDRY_3DS_HOLDS_ENABLED --project-ref iqnmpvxgdwoixfxmqhba
supabase secrets unset LAUNDRY_3DS_HOLDS_ALLOWLIST --project-ref iqnmpvxgdwoixfxmqhba
```

Older TestFlight builds that do not contain #41 have no Verify your card banner. While the flag is on, those builds can land on `authentication_required` and show nothing for the hold.

## Backend error alerts

`0026_backend_error_alerts` seeds `private.alert_dispatch` (`id = 1`). `dispatch_backend_error_alerts` records an `alert-sender` error, which `check-backend-errors` then raises, when that row is missing or `function_url` is blank, and when `alert_signing_secret` is not in Vault.

A stripe-webhook fingerprint is the source, the message, `seen_count`, and `stripe_event_id`. A different Stripe event with the same reason pages inside the hour. A reclaim of the same event pages when `seen_count` changes.

An unmarked send claim lasts 2 minutes. That lease is separate from the 60-minute dedupe on a sent claim. When the lease expires, the dispatcher records an `alert-sender` failure and the open error is sent again.

A later successful send sets `resolved_at` and `acknowledged_at` on the open `alert-sender` row for that incident, and the health check clears.

`private.redact_text` is the send-time redaction. The dispatcher payload builder runs it (through `public.redact_alert_text`) and `send-backend-alert` runs the same rules again, so a row inserted without `record_backend_error` is still covered. That includes unseparated and E.164 phone numbers, `seti_` secrets, and `sk_live_` / `rk_live_` / `pk_live_` / `whsec_` keys. `0034_alert_redaction_followups` strips spaces, dots, and dashes from a 13-19 digit run before the Luhn check, and keeps only the leading E.164 prefix (15 digits max) of a spaced international number so a following date stays.

Set the edge secrets and the Vault secret to the same signing value. Do not commit them.

- `ALERT_DESTINATION` must be set explicitly at deploy. It is `sentry`, `email`, or `none`. Unset is `none`. `none` still writes `private.alert_heartbeats` and returns `configured: false`. A 200 with `configured: false` does not clear an open alert-sender incident.
- `SENTRY_DSN` is the Sentry DSN. It is placed in the envelope header and is not logged.
- `ALERT_EMAIL_WEBHOOK_URL` is the email webhook. `ALERT_EMAIL_WEBHOOK_TOKEN` is sent as `Authorization: Bearer`.
- `ALERT_SIGNING_SECRET` verifies `x-alert-signature` over the timestamp, nonce, and body. The same value is Vault secret `alert_signing_secret`, which the cron uses to sign. It is not the push secret.
- `function_url` on `private.alert_dispatch` is the `send-backend-alert` URL, for example `https://iqnmpvxgdwoixfxmqhba.supabase.co/functions/v1/send-backend-alert`.

Smoke test after deploy: insert one unacknowledged `private.backend_errors` row, wait one cron tick (`*/5`), and expect exactly one alert, a 200 in `net._http_response`, and no second send for 55 minutes.
