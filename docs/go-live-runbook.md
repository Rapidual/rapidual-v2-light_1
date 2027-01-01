# Go-live runbook

Every step from a merged branch to the App Store, in order. **Nothing here has been run.** The founder, or someone he names, runs each step. Secret values never go in chat, a PR, or a commit.

Project: `iqnmpvxgdwoixfxmqhba`. Functions live at `https://iqnmpvxgdwoixfxmqhba.supabase.co/functions/v1/<name>`.

**The date that matters: Newport Beach's one-time pickup on Thursday, December 31 needs migrations through 0049 on the hosted database first.** Until then customers can also still book December 25.

**The hosted database is at 0070 now. Use [release-1.2.md](release-1.2.md).** Deploying release 1.1 onto a 1.0 database? Use [release-1.1.md](release-1.1.md). The steps below start from an empty launch and explain each part.

## 0. Before you start

- [ ] rapidual.com/privacy, /terms, and /support all load. The privacy page says you collect license, insurance, and registration photos if you'll take driver applications.
- [ ] The branch you deploy is merged, and its CI is green. Write down its commit.
- [ ] You have the database connection string, set as `DATABASE_URL` in your own terminal.
- [ ] An hour with few customers. Never on a pickup morning.

## 1. Database

```bash
git checkout <the merged commit>
supabase login
supabase link --project-ref iqnmpvxgdwoixfxmqhba

# What's applied, and what's next. Changes nothing.
python3 scripts/apply_migs.py --mode apply --check-only

# Back up. Don't go on without this file.
supabase db dump --db-url "$DATABASE_URL" -f backup-schema.sql
supabase db dump --db-url "$DATABASE_URL" --data-only -x storage.buckets -f backup-data.sql
```

Expect 0001 to 0012 applied. If it says anything else, stop and ask.

```bash
python3 scripts/apply_migs.py --fail-on-warning --to 0016
```

**0017 is a set of three, inside 5 minutes.** `vault` below makes a secret without printing it.

```bash
vault() { f=$(mktemp); chmod 600 "$f"; printf %s "$2" > "$f"; psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q >/dev/null <<SQL
\set v \`cat "$f"\`
select vault.create_secret(:'v', '$1');
SQL
rm -f "$f"; }

PUSH=$(openssl rand -hex 32); vault push_dispatch_secret "$PUSH"
python3 scripts/apply_migs.py --fail-on-warning --to 0017
supabase functions deploy send-push
```

Send yourself one push from the app and check it arrives. Then:

```bash
python3 scripts/apply_migs.py --fail-on-warning
python3 scripts/apply_migs.py --mode verify
```

`verify` must report no differences. If any file fails, that file is undone and the rest wait. Fix the cause before you go on. Don't use `supabase db push`: it skips the record.

**Check Newport.** In the SQL editor:

```sql
select public.closed_date_name('2026-12-25'), public.is_extra_pickup_day('oc-newport-coast', '2026-12-31');
```

Expect `Christmas Day` and `true`.

## 2. Secrets

Make each random value once and use it in both places it's needed. Close the terminal when you're done.

```bash
REPORT=$(openssl rand -hex 32); ROUTES=$(openssl rand -hex 32); ALERT=$(openssl rand -hex 32); RETRY=$(openssl rand -hex 32); SWEEP=$(openssl rand -hex 32)
FN=https://iqnmpvxgdwoixfxmqhba.supabase.co/functions/v1

supabase secrets set REPORT_EMAIL_SECRET="$REPORT" ROUTE_DISTANCES_SECRET="$ROUTES" ALERT_SIGNING_SECRET="$ALERT" LAUNDRY_RETRY_SECRET="$RETRY" CART_SWEEP_SECRET="$SWEEP"
vault report_email_secret "$REPORT";    vault report_email_url "$FN/email-problem-report"
vault route_distances_secret "$ROUTES"; vault route_distances_url "$FN/compute-route-distances"
vault alert_signing_secret "$ALERT"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v retry="$RETRY" -v sweep="$SWEEP" -v fn="$FN" -q <<'SQL'
insert into private.laundry_retry (id, function_url, secret) values (1, :'fn' || '/stripe-retry-laundry', :'retry')
  on conflict (id) do update set function_url = excluded.function_url, secret = excluded.secret;
insert into private.cart_sweep (id, function_url, secret) values (1, :'fn' || '/stripe-sweep-abandoned-carts', :'sweep')
  on conflict (id) do update set function_url = excluded.function_url, secret = excluded.secret;
SQL
```

If `vault` says a name exists, it was set before. Leave it unless you're replacing both copies.

| Secret | Where it comes from | Without it |
|---|---|---|
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_ACCOUNT_ID` | Stripe. A restricted key also needs write access to Refunds | No charges |
| `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | Apple Developer, Keys, with Sign in with Apple on | Deleting still works. The app then shows an Apple customer how to remove Rapidual from their Apple account by hand. With the key, we do it for them |
| `RESEND_API_KEY`, `REPORT_EMAIL_TO`, `REPORT_EMAIL_FROM` | Resend, with a verified domain and a key that can only send | Reports still show in Admin, with no email |
| `MAPBOX_SERVER_TOKEN` | Mapbox, a secret token | Miles are an estimate, and say so |
| `WASHHQ_FN_SECRET` | `openssl rand -hex 32` | Only signed-in WashHQ staff can record a count |
| `ALERT_DESTINATION` | `email`, with `ALERT_EMAIL_WEBHOOK_URL` and `ALERT_EMAIL_WEBHOOK_TOKEN` | `check-backend-errors` stays red |
| `ALERT_DESTINATION=sentry` and `SENTRY_DSN` | Instead of email: a Sentry project for the server | Same |
| `CHECKR_API_KEY`, `CHECKR_PACKAGE` | Checkr. See `driver-checks.md` | Nobody can be approved to drive |

Set each with `supabase secrets set NAME=value`.

### Emails from sign-in

Do this before launch. Without it, nobody can reset a password.

1. **Send through Resend.** In Supabase: Authentication, Emails, SMTP settings. Turn on custom SMTP, with host `smtp.resend.com`, port `465`, username `resend`, and a Resend key as the password. Until you do, Supabase [only emails people on your own team](https://supabase.com/docs/guides/auth/auth-smtp), so a customer's code never arrives.
2. **Show the code.** Authentication, Emails, Reset password. Set the subject to `Your Rapidual code` and paste `supabase/templates/recovery.html` as the body. The app asks for the code. The standard email may show only a link, which the app doesn't open.
3. **Password length.** Authentication, Providers, Email. Set the minimum to 8, the same as the app.
4. **Try it.** Log out, tap Forgot your password, and finish it.

The app works with "Confirm email" on or off. On, a new customer has to open a link before logging in.

## 3. Functions

```bash
supabase functions deploy stripe-setup-laundry stripe-record-bag-count stripe-retry-laundry stripe-charge-cart stripe-charge-tip stripe-payment-methods stripe-webhook stripe-sweep-abandoned-carts stripe-charge-bag resolve-bag-count refund-order quote-laundry send-backend-alert compute-route-distances email-problem-report driver-check checkr-webhook driver-payouts run-driver-payouts
supabase functions deploy delete-account     # works without the Apple secrets, better with them
```

## 4. Stripe webhook

**Leave every old endpoint on.** The new code ignores an event it has already handled, so two endpoints are safe.

1. Stripe, Developers, Webhooks, Add endpoint: `https://iqnmpvxgdwoixfxmqhba.supabase.co/functions/v1/stripe-webhook`
2. Events: `payment_intent.succeeded`, `setup_intent.succeeded`, `refund.updated`, and `refund.failed`. The last two say when a bag count refund lands or bounces.
3. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
4. Use Stripe's Send test event. Expect 200.

Do this in test mode first, all the way through step 5. Before live keys, read step 6 of [app-store-submission.md](app-store-submission.md): everyone who tested has to be moved over, or they can't save a card.

## 5. Smoke test, in Stripe test mode

First, one command: `pnpm pilot-smoke --write <project-ref>`. It books a pickup as a throwaway customer and takes it back out. [pilot-smoke.md](pilot-smoke.md) says what it checks. Then, by hand:

- [ ] Sign up, add a 92660 address, and book. December 25 and January 1 aren't offered. December 31 is.
- [ ] Assign the pickup, drive it, scan it in, and count it. The price on screen is the price charged.
- [ ] Send a problem report. It's in Admin, and in your email.
- [ ] Cancel an order. Nothing is charged.
- [ ] On a charged order, open the receipt and tap **Is the bag count wrong?** Refund it in Admin, Reports. Stripe shows one refund for the difference.
- [ ] `select count(*) from private.backend_errors where acknowledged_at is null;` returns 0.

## 6. App build (one app)

```bash
cd apps/consumer
eas env:list --environment preview        # TestFlight. Expect the five names below, with a pk_test_ Stripe key
eas build --platform ios --profile testflight
eas submit --platform ios --profile testflight --latest
```

`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_MAPBOX_TOKEN`, and the secret `MAPBOX_DOWNLOAD_TOKEN`. A build with one missing stops and names it. A TestFlight build with a live Stripe key stops too.

The App Store build is the same with `--profile production`, which reads the `production` environment. Build numbers go up on their own. The version is 1.2.0.

**Crash reports (optional, off until you do this).** Make a free Sentry account with an organization called `rapidual` and a React Native project called `consumer`. Then, before the build:

```bash
eas env:create --environment production --name EXPO_PUBLIC_SENTRY_DSN --visibility plaintext
eas env:create --environment production --name SENTRY_AUTH_TOKEN --visibility secret   # so crashes show readable code
```

Each command asks for the value, so it doesn't end up in your shell history. Without the first, nothing is sent. Without the second, the build still works and crash reports are hard to read. Reports leave out names, emails, phone numbers, addresses, locations, and payment ids, and never record the screen.

With crash reports on, App Store Connect's privacy answers need one more: **Crash Data, not linked to the user, for App Functionality.** The privacy page should name Sentry.

## 7. TestFlight

1. App Store Connect, TestFlight, External Testing, add a group called `Launch testers`.
2. Add the build. Paste the notes from `apps/consumer/store.config.js`. The first external build waits for Apple's beta review.
3. Test on a real iPhone. **None of this has run on one yet:** cold launch, Apple Pay, the camera, bag scans, push, background location while online, and dark mode.

**Apple Pay is off, and that's safe:** customers pay by card. To turn it on, in this order:

1. Make the merchant ID. Apple Developer, **Identifiers**, **+**, **Merchant IDs** (developer.apple.com/account/resources/identifiers/add/merchant). Description `Rapidual`, identifier `merchant.com.rapidual`. Skip this if it's already listed.
2. Give it to the app. **Identifiers**, `com.rapidual.consumer`, check **Apple Pay Payment Processing**, **Edit**, pick `merchant.com.rapidual`, save.
3. Give Stripe the certificate. dashboard.stripe.com/settings/ios_certificates, **Add new application**. Stripe gives you a request file. In Apple Developer, open `merchant.com.rapidual`, make an **Apple Pay Payment Processing Certificate** from that file, download it, and upload it to Stripe. Use Stripe's file, not one your Mac makes.
4. Turn it on and build. Sign in to Apple when `eas build` asks, so it makes a new provisioning profile. The old one doesn't allow Apple Pay.

   ```bash
   cd apps/consumer
   eas env:create --environment preview --name EXPO_PUBLIC_APPLE_PAY --value 1 --visibility plaintext
   eas build --platform ios --profile testflight
   ```

5. Turn on `apple_pay` for one tester, the same way as any other switch. Without it, the build shows cards only.
6. Try it with a real card in Wallet. With Stripe's test keys, the card isn't charged. Stripe's test cards can't be added to Wallet.

Before steps 1 and 2, that build won't sign. To turn it off right away, turn off `apple_pay`. `pnpm pilot-preflight` says which of these are done.

## 8. App Store

Follow [app-store-submission.md](app-store-submission.md), start to finish. It covers the review accounts, the privacy answers, moving from test cards to real ones, and the submit button.

## 9. Switches

**January's order is in [launch-checklist-jan2027.md](launch-checklist-jan2027.md).** Most of them are in Admin, Account, Switches. The ones here aren't.

All off at launch, except pickup days. Run in the SQL editor.

| Turn on | Command | Only after |
|---|---|---|
| Driver applications | `update public.app_settings set value = 'true' where key = 'driver_applications_open';` | The privacy page covers their photos |
| Background checks | `driver-checks.md`, "Turning it on" | A Checkr account |
| More pickup days | Admin, Account, Pickup days | You have a driver for that day |
| Real WashHQ address | [launch-checklist-jan2027.md](launch-checklist-jan2027.md), step 3 | You have the address. Miles and CO2 start counting. |
| Driver payouts | See "Driver payouts" below | A lawyer says drivers are contractors, and Stripe Connect is on |
| Store applications | `update public.app_settings set value = 'true' where key = 'partner_applications_open';` | You're ready to answer them. Shoppers see nothing yet. |
| Marketplace | See "Store orders" below | A real partner, a sales tax rate from an accountant, and drivers who can be sent to a store |

## Driver payouts (0063)

Off until you change a switch. While it's off, the app still records trips, tips, and cancel fees, so nothing earned is lost. **Pay for scheduled routes isn't part of this.** If your lawyer says drivers are employees, use payroll and leave it off.

1. Stripe, Connect: turn it on, choose Express, and fill in your brand. To let drivers get paid right away for a fee, turn on Instant Payouts there. Do all of this in test mode first.
2. In the same terminal as step 2 of this runbook:

   ```bash
   PAY=$(openssl rand -hex 32)
   supabase secrets set DRIVER_PAYOUTS_SECRET="$PAY"
   vault driver_payouts_secret "$PAY"; vault driver_payouts_url "$FN/run-driver-payouts"
   ```

3. Deploy `driver-payouts` and `run-driver-payouts`.
4. Turn it on for test keys: `update public.app_settings set value = '{"mode": "test"}' where key = 'driver_payouts';`
5. In the app as a driver: Drive, Earnings, Pay, Continue to Stripe. Use Stripe's test details.
6. `select public.driver_payouts_tick();` pays anything earned before this Monday. It says `nothing due` when there isn't any. Check the transfer in Stripe, under Connect.
7. For real money, set live keys first, then `"mode": "live"`. If the switch and the key don't match, nobody is paid. Test accounts don't carry over, so each driver sets up again.

It runs every morning at 9 (10 in summer). Stripe needs enough in your balance. If it doesn't have enough, the payout fails, you get a backend alert, and it tries again the next morning.

## Money watch (0133)

1. In the same terminal as step 2 of this runbook:

   ```bash
   WATCH=$(openssl rand -hex 32)
   supabase secrets set STRIPE_WATCH_SECRET="$WATCH"
   vault stripe_watch_secret "$WATCH"; vault stripe_watch_url "$FN/stripe-watch"
   ```
2. Deploy `stripe-watch`. No webhook changes.
3. Admin, Account, Switches: turn on War room, then Money watch. The war room has a **Money** tab.

## Store orders (0064)

Two switches, both off. `marketplace_open` shows stores. `shop.enabled` lets people order. **Leave both off until a store is live and a driver is working.**

1. In the same terminal as step 2 of this runbook:

   ```bash
   SHOP=$(openssl rand -hex 32)
   supabase secrets set SHOP_ORDERS_SECRET="$SHOP"
   vault shop_orders_secret "$SHOP"; vault shop_orders_url "$FN/settle-shop-orders"
   ```

   Without it, stores can answer, but nobody is charged, and a backend alert says so.
2. Deploy `stripe-webhook` again. Deploy `shop-checkout` and `settle-shop-orders` for the first time. The webhook needs `payment_intent.amount_capturable_updated`, `payment_intent.succeeded`, and `refund.updated`.
3. Sales tax. Get the rate for each delivery ZIP from your accountant, and ask which items aren't taxed. Every item is taxed at the ZIP's rate today, and delivery isn't. Set each rate times 100, so 7.75% is 775. A ZIP with no rate can't order:
   `update public.app_settings set value = jsonb_set(value, '{tax_bps,92660}', '<rate x 100>') where key = 'shop';`
4. Try it with test keys on your own account first: `update public.app_settings set value = jsonb_set(value, '{testers}', '["<your user id>"]') where key = 'shop';`
5. The fee, the smallest order, and the time a store has to answer are in the same row: `delivery_cents`, `minimum_cents`, `confirm_minutes`.

### Getting orders delivered (0067)

Apply 0067 after 0066. A paid order lands on the Assign tab as one stop per store and one at the door. Pick a driver on any of them and all of them move.

- **Ordering hours.** Orders are taken 9 AM to 5 PM, Monday to Friday. Change the hours with
  `update public.app_settings set value = value || '{"order_from":"09:00","order_until":"17:00"}' where key = 'shop';`
- **Weekends (0119).** Off to start. Stores can deliver on days laundry doesn't. 0 is Sunday, and 6 is Saturday. Turn it on once a driver works both days, because an order that's paid on a Saturday goes out that Saturday.
  `update public.app_settings set value = value || '{"days":[0,1,2,3,4,5,6]}' where key = 'shop';`
  Back to weekdays: `update public.app_settings set value = value - 'days' where key = 'shop';`
  Checkout, "get it today," and the driver's stops all follow it. A store that's closed that day in its own hours still can't be ordered from. Closed dates are closed for both.
- **Let the app pick the driver.** Off to start. When it's on, an order goes by itself to the online driver it adds the least driving for, up to 40 minutes. Otherwise it waits for you.
  `update public.app_settings set value = value || '{"auto_assign":true}' where key = 'shop';`
- **The minutes are an estimate** from straight-line distance, not live traffic. "Location unknown" means the driver has no stops today and hasn't shared where they are.
- **When a delivery goes wrong**, it shows as Problem in Store orders. Call the customer, then send it out again, or refund it and close it.

### Product photos (0068)

Apply 0068 after 0067. It makes a public bucket named `product-photos`. Stores add photos in the app, and only to their own folder. The app takes out where a photo was taken before it goes up.

- Photos are public, since shoppers see them. Nobody can list them.
- Replacing a photo leaves the old file in the bucket. To delete one, use Storage in the Supabase dashboard.
- To take down a bad photo, sign in as an admin, open the product in Shop, and tap Take this down. The store sees your reason. Then delete the file.

### Best sellers (0069)

Apply 0069 after 0068. Stores see what sold in the last 30 days. Nothing to turn on. The page for new stores is ready to paste from `docs/partners-page.md`.

### Store ratings (0070)

Apply 0070 after 0069. Customers can rate each store for 30 days after delivery. The store sees its average and the words, never a name. Shoppers don't see ratings. Rolling back deletes them.

### Paying stores (0066)

Off until you change a switch. Sales are recorded either way. Do "Driver payouts" step 1 first, since it's the same Stripe Connect.

1. In the same terminal:

   ```bash
   STORES=$(openssl rand -hex 32)
   supabase secrets set PARTNER_PAYOUTS_SECRET="$STORES"
   vault partner_payouts_secret "$STORES"; vault partner_payouts_url "$FN/run-partner-payouts"
   ```

2. Deploy `partner-payouts` and `run-partner-payouts`. Deploy `driver-payouts` and `run-driver-payouts` again, because they share code now.
3. Test keys: `update public.app_settings set value = '{"mode": "test"}' where key = 'partner_payouts';` Then as a store: Account, Pay, Continue to Stripe.
4. `select public.partner_payouts_tick();` pays anything sold before this Monday.
5. For real money, set live keys first, then `"mode": "live"`.

A partner's rate is `partners.commission_bps`, 1500 for 15%. The free days are `commission_free_days` in the `shop` setting. Neither changes orders already made.

## On-demand pickup (0055 to 0060)

Applying these changes nothing a customer or driver can see. On-demand is off, and driver offers have their own switch, also off.

1. Apply 0055 to 0060 in order. 0056 turns on the PostGIS extension in the `extensions` schema.
2. Deploy `send-push`, `stripe-webhook`, `stripe-record-bag-count`, and `stripe-retry-laundry` again. Deploy `request-pickup`, `cancel-pickup`, and `settle-job-holds` for the first time.
3. Set the secret that lets the database release holds, in the same terminal as step 2 of this runbook. Without it, holds on canceled pickups wait, and a backend alert says so.

   ```bash
   HOLDS=$(openssl rand -hex 32)
   supabase secrets set JOB_HOLDS_SECRET="$HOLDS"
   vault job_holds_secret "$HOLDS"; vault job_holds_url "$FN/settle-job-holds"
   ```

4. In Stripe **test mode**, add the event `payment_intent.amount_capturable_updated` to the webhook. Leave the old webhooks on.
5. Check that the search runs: `select status, count(*) from cron.job_run_details d join cron.job j using (jobid) where j.jobname = 'dispatch-tick' group by 1`. Every row should say `succeeded`.
6. Leave both switches alone. Turn nothing on until a lawyer has settled how drivers are classified and the customer and driver screens are in. To try it on your own phones first, open Admin, Account, **Pick up now**. Add yourself as a test customer and one approved driver as a test driver, then turn on "Offer trips to test drivers." Nobody else sees anything.

## If something goes wrong

| What | Do this |
|---|---|
| The app is broken | App Store Connect: remove the build from testing, or pause a phased release. Build 14 still works with this database, but can't earn or redeem points. |
| A function is broken | `git checkout <last good commit>` and deploy that one function again |
| Charges look wrong | Take `stripe-record-bag-count` down: `supabase functions delete stripe-record-bag-count`. Nothing is charged, and counts can't be recorded, until you deploy it again. Write them down. |
| A migration is wrong | The commands in [pilot-dec28-runbook.md](pilot-dec28-runbook.md), section 7, newest first. Each file in `supabase/rollbacks` says what it deletes. |
| Data is lost | Stop. Use the dashboard's own backup. The two files can't be loaded into hosted: they go into a new project built from the migrations, as [pilot-dec28-runbook.md](pilot-dec28-runbook.md) says. Compare, then copy back what's missing. |

After any of these, check `private.backend_errors` and the Stripe dashboard before you turn anything back on.
