# Backend

## Migration numbers

Versions come from the files in `supabase/migrations`. `scripts/migration_order.py` is the check. `scripts/apply-migrations.sh` and `scripts/apply_migs.py` both use it.

`scripts/retired-migration-versions.txt` is the only extra list, and it is rarely edited. A retired number is never reused. Gap checks skip it. A retired number above the highest file is not a gap. A file that uses a retired number is refused.

| Number | Where it stands |
| --- | --- |
| 0019 | Retired 2026-12-10. #35 renamed it to 0025. |
| 0023 | Retired 2026-12-10. Shop was renumbered off this slot. |
| 0024 | #37, live-charge duplicates. |
| 0025 | #35, laundry charge follow-ups. |
| 0026 | #42. |
| 0027 | P31-6 follow-up. |

Shop takes the next free number when its PR opens.

### Apply mode

`--mode apply` is the default. It is the gate at deploy, along with merge order. The checkout must be contiguous from `0001` except retired numbers. Check-only refuses a pending file whose number is lower than the highest version recorded on the target. It also refuses a recorded version that has no file in this checkout. A missing file such as `0010` is a gap, and the refusal names `0010`.

`scripts/apply-migrations.sh` uses this mode. Offline check: `APPLIED_VERSIONS=0001,0002,... --check-only`.

### PR mode

`--mode pr` is for CI on a stacked or independent checkout, which does not contain every historical file. It compares this checkout with the base branch (`origin/main`, or the PR base ref passed with `--base`). New files must be numbered above every file on the base, with no duplicates, no retired numbers, and no malformed names. A gap between the base's highest file and the PR's files is allowed only in this mode. The checker prints a warning that lists the numbers it expects from other PRs.

A new migration is the next file at the end of the sequence, `supabase/migrations/NNNN_description.sql`. That PR does not edit a required-version list.

A malformed or duplicate line in the retired file, a malformed migration filename, or two files with the same numeric prefix exits 1 with one line. It does not print a traceback.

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
3. On that TestFlight build, complete a device 3DS check with card `4000 0027 6000 3184`. Do not turn the flag on before that check passes. Then set the secret. `stripe-retry-laundry` and `stripe-record-bag-count` call `Deno.env.get("LAUNDRY_3DS_HOLDS_ENABLED")` on each request. Supabase serves a new secret to the next invocation without a function redeploy. With the flag on, an owner retry reconfirms the same PaymentIntent on-session (`off_session=false`, `use_stripe_sdk=true`, idempotency key `laundry-3ds-confirm:<pi_id>:<claim_nonce>`) so the app can call `handleNextAction`. It does not create a second PaymentIntent.

```bash
supabase secrets set LAUNDRY_3DS_HOLDS_ENABLED=true --project-ref iqnmpvxgdwoixfxmqhba
```

4. Rollback is unsetting the flag. Behavior returns to `payment_needed`. No function redeploy.

```bash
supabase secrets unset LAUNDRY_3DS_HOLDS_ENABLED --project-ref iqnmpvxgdwoixfxmqhba
```

Older TestFlight builds that do not contain #41 have no Verify your card banner. While the flag is on, those builds can land on `authentication_required` and show nothing for the hold.

## Backend error alerts

`0026_backend_error_alerts` seeds `private.alert_dispatch` (`id = 1`). `dispatch_backend_error_alerts` records an `alert-sender` error, which `check-backend-errors` then raises, when that row is missing or `function_url` is blank, and when `alert_signing_secret` is not in Vault.

A stripe-webhook fingerprint is the source, the message, `seen_count`, and `stripe_event_id`. A different Stripe event with the same reason pages inside the hour. A reclaim of the same event pages when `seen_count` changes.

An unmarked send claim lasts 2 minutes. That lease is separate from the 60-minute dedupe on a sent claim. When the lease expires, the dispatcher records an `alert-sender` failure and the open error is sent again.

A later successful send sets `resolved_at` and `acknowledged_at` on the open `alert-sender` row for that incident, and the health check clears.

`private.redact_text` is the send-time redaction. The dispatcher payload builder runs it (through `public.redact_alert_text`) and `send-backend-alert` runs the same rules again, so a row inserted without `record_backend_error` is still covered. That includes unseparated and E.164 phone numbers, `seti_` secrets, and `sk_live_` / `rk_live_` / `pk_live_` / `whsec_` keys.

Set the edge secrets and the Vault secret to the same signing value. Do not commit them.

- `ALERT_DESTINATION` is `sentry`, `email`, or `none`. Unset is `none`. `none` still writes `private.alert_heartbeats` and the function returns `configured: false` with `no destination is configured`.
- `SENTRY_DSN` is the Sentry DSN. It is placed in the envelope header and is not logged.
- `ALERT_EMAIL_WEBHOOK_URL` is the email webhook. `ALERT_EMAIL_WEBHOOK_TOKEN` is sent as `Authorization: Bearer`.
- `ALERT_SIGNING_SECRET` verifies `x-alert-signature` over the timestamp, nonce, and body. The same value is Vault secret `alert_signing_secret`, which the cron uses to sign. It is not the push secret.
- `function_url` on `private.alert_dispatch` is the `send-backend-alert` URL, for example `https://iqnmpvxgdwoixfxmqhba.supabase.co/functions/v1/send-backend-alert`.

Smoke test after deploy: insert one unacknowledged `private.backend_errors` row, wait one cron tick (`*/5`), and expect exactly one alert, a 200 in `net._http_response`, and no second send for 55 minutes.
