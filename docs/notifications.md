# Transactional notifications

`notify-transactional` is the push and email engine for six events:

| Event | Who hears it |
| --- | --- |
| `order.confirmed` | The customer, after a laundry pickup is booked |
| `driver.en_route` | The customer, when the driver is heading to pickup |
| `laundry.checked_in` | The customer, when bags are checked in at WashHQ |
| `laundry.out_for_return` | The customer, when bags leave for return delivery |
| `laundry.feedback_48h` | The customer, 48 hours after return, if they have not rated |
| `report.escalated` | `REPORT_EMAIL_TO`, or `NOTIFY_ESCALATE_TO`, or `thomas@rapidual.com` |

The first email for a new problem report stays in `email-problem-report`. This function only escalates a report that is still open.

## Switches

Everything is off until it is turned on. A missing `app_settings.txn_notify` row is off.

```sql
-- Leave this unset until you mean to send.
insert into public.app_settings (key, value)
values ('txn_notify', '{"enabled": true, "push": true, "email": true}')
on conflict (key) do update set value = excluded.value;
```

`TXN_NOTIFY_ENABLED`, `TXN_NOTIFY_PUSH`, and `TXN_NOTIFY_EMAIL` can turn the same switches on from function env. Channels stay off unless their own switch is true.

No migration ships with this engine. Main ends at `0093`. Open pull requests already hold `0094` and `0095` (#187 and #188), `0096`–`0098` and `0100` (Routing 3.0), `0099` (#189), `0101` (#194), and `0102` (#195). A missing settings row is enough to stay off, and this PR stays rebaseable without taking a number.

## Providers

Push uses APNs when `APNS_TEAM_ID`, `APNS_KEY_ID`, and `APNS_PRIVATE_KEY` (the `.p8` text) are set. Phones that still register an Expo token go through the existing `send-push` function.

Email uses Resend when `RESEND_API_KEY` is set, the same key `email-problem-report` uses. If Resend is unset and `SMTP_HOST` is set, it sends SMTP.

`NOTIFY_DRY_RUN=1`, or a missing key, records the payload and sends nothing. Adding the real `.p8` or email key later needs no code change.

`NOTIFY_EMAIL_FROM` or `REPORT_EMAIL_FROM` is the sender. Secrets stay in function env and Vault. None of them belong in the repository.

## Call it

Admin session, or a body signed with `NOTIFY_FN_SECRET` (`x-notify-signature`, same ten-minute window as other signed jobs):

```bash
curl -X POST "$SUPABASE_URL/functions/v1/notify-transactional" \
  -H "Authorization: Bearer $ADMIN_JWT" \
  -H "Content-Type: application/json" \
  -d '{"action":"dispatch","event":"order.confirmed","orderId":"<orders.id>"}'
```

`scan_feedback` and `scan_escalations` look up due rows and send each one once. A retry with the same event and id does not send again.
