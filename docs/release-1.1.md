# Release 1.1: deploy order

Database, then functions, then the app build. **Nothing here has been run on the hosted project.** The 1.0 app keeps working after steps 1 and 2, so there's no rush between them and step 3.

Start only when 1.0 is done: the hosted database is at 0049, and `python3 scripts/apply_migs.py --mode verify` reports no differences.

## 1. Database: 0050 to 0070

```bash
git checkout <the merged commit>
supabase db dump --db-url "$DATABASE_URL" -f backup-schema.sql
supabase db dump --db-url "$DATABASE_URL" --data-only -x storage.buckets -f backup-data.sql

python3 scripts/apply_migs.py --mode apply --check-only     # expect exactly 0050 to 0070
python3 scripts/apply_migs.py --fail-on-warning
python3 scripts/apply_migs.py --mode verify
```

- 0056 turns on PostGIS, and 0053 turns on `pg_trgm`, both in the `extensions` schema.
- Everything that customers or drivers could newly see is off.
- Seven timers start: `dispatch-tick`, `settle-job-holds`, `shop-orders`, `driver-payouts`, `partner-payouts`, `remind-driver-documents`, and `trim-cron-log`, which keeps three days of timer history. With the switches off, the rest find nothing to do.
- Each file can run twice. To go back, use the commands in [pilot-dec28-runbook.md](pilot-dec28-runbook.md), section 7, newest first. CI proves that going back to 0049 leaves the schema as it was. Rolling back deletes whatever the new features stored, and stops if there's money on record.

## 2. Secrets, then functions

Names only. Values come from the runbook, sections 2 and "On-demand pickup".

| Name | Needed for | Now or later |
|---|---|---|
| `JOB_HOLDS_SECRET`, and vault `job_holds_secret`, `job_holds_url` | Letting go of card holds on canceled on-demand pickups | Before on-demand is tested |
| `SHOP_ORDERS_SECRET`, and vault `shop_orders_secret`, `shop_orders_url` | Charging and releasing store orders | Before the marketplace opens |
| `DRIVER_PAYOUTS_SECRET`, and vault `driver_payouts_secret`, `driver_payouts_url` | Weekly driver pay | Before driver payouts |
| `PARTNER_PAYOUTS_SECRET`, and vault `partner_payouts_secret`, `partner_payouts_url` | Weekly store pay | Before store payouts |
| `CHECKR_API_KEY`, `CHECKR_PACKAGE`, `CHECKR_WEBHOOK_KEY` | Background checks | Before approving a driver |

None of them is needed to ship 1.1 with the switches off.

```bash
# Changed since 1.0, some only in how they find their files (#143). Deploy these now.
supabase functions deploy compute-route-distances email-problem-report quote-laundry send-backend-alert send-push stripe-charge-cart stripe-charge-tip stripe-payment-methods stripe-record-bag-count stripe-retry-laundry stripe-setup-laundry stripe-sweep-abandoned-carts stripe-webhook
supabase functions deploy delete-account     # works without the three APPLE_ secrets, better with them

# New. Each does nothing until its switch is on.
supabase functions deploy cancel-pickup checkr-webhook driver-check driver-payouts partner-payouts refund-order request-pickup resolve-bag-count run-driver-payouts run-partner-payouts settle-job-holds settle-shop-orders shop-checkout
```

**Email.** Password reset is new in 1.1. Do "Emails from sign-in" in the runbook, or no code ever reaches a customer.

**Stripe.** Leave every webhook on. When you test on-demand or stores, add `payment_intent.amount_capturable_updated` in test mode.

## 3. App build

Needs a new build, not an update over the air: it adds the camera scanner, background location for drivers, the document picker, and crash reporting.

Optional build variables: `EXPO_PUBLIC_SENTRY_DSN` and `SENTRY_AUTH_TOKEN`. Without them, no crash reports are sent.

## 4. Check

- Book a pickup in Stripe test mode, and see it in Admin, Assign.
- `select key, value from public.app_settings where key in ('marketplace_open','partner_applications_open','driver_applications_open','driver_background_checks');` Expect false, false, false, and "off".
- `select key, value ->> 'enabled', value ->> 'mode', value ->> 'driver_offers' from public.app_settings where key in ('on_demand','shop','driver_payouts','partner_payouts');` Expect false or off everywhere.
- `select count(*), min(opens), max(closes) from public.on_demand_areas where enabled;` Expect 21, 08:00, 20:00.

## 5. What's off, and how it opens

| Off | Opens with | Only after |
|---|---|---|
| On-demand pickup | Admin, Pick up now | Prop 22 is settled, and drivers are scheduled |
| Offers to drivers | Admin, Pick up now | Same |
| Driver payouts | `driver_payouts` | Same, and Stripe Connect |
| Store payouts | `partner_payouts` | Stripe Connect |
| Marketplace and store checkout | `marketplace_open`, `shop` | A store, a sales tax rate, and seller terms |
| Store and driver applications | `partner_applications_open`, `driver_applications_open` | The privacy page is up |
| Background checks | `driver_background_checks` | A Checkr account |
