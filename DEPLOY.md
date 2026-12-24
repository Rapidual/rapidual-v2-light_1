# Rapidual — Going Live (zero → running on a device)

This is the exact sequence to take Rapidual from source to a real dev build with
Supabase, Stripe, Mapbox, push, QR, and live location all working.

> Every step here runs against **your own** Supabase / Stripe / Mapbox / Expo
> accounts. Nothing in this repo contains secrets — you paste your keys locally.
> The two helper scripts in `scripts/` wrap the commands and refuse to run if a
> prerequisite or key is missing, so you can't half-deploy by accident.

---

## 0. Accounts & tools you'll need

**Accounts (free tiers are fine to start):**
- Supabase project — https://supabase.com
- Stripe account (test mode) — https://dashboard.stripe.com
- Mapbox account — https://account.mapbox.com
- Expo (EAS) account — https://expo.dev
- **Apple Developer ($99/yr)** — only required for an iOS build on a *physical*
  iPhone (push + background location). iOS Simulator and Android device builds
  don't need it.

**Tools:**
```bash
node -v            # ≥ 20
corepack enable && corepack prepare pnpm@9 --activate
npm i -g supabase eas-cli
# For local device runs: Xcode (iOS) and/or Android Studio (Android), Watchman.
```

---

## 1. Install & environment

```bash
pnpm install                       # installs the whole monorepo
cp .env.example apps/consumer/.env # then fill it in (see below)
cp .env.example apps/driver/.env
```

Fill `apps/consumer/.env` (driver needs the Mapbox + Supabase values too):

| Variable | Where it comes from |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | same page → `anon` `public` key (safe to ship) |
| `EXPO_PUBLIC_MAPBOX_TOKEN` | Mapbox → Tokens → a **public** `pk.*` token |
| `MAPBOX_DOWNLOAD_TOKEN` | Mapbox → Tokens → a **secret** `sk.*` token with `Downloads:Read` (build-time only, never bundled) |
| `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Stripe → Developers → API keys → `pk_test_*` |

> The Stripe **secret** key never goes in `.env` — it lives in Supabase (step 3).

---

## Stripe webhook and migration 0027

Apply `0027_requeue_mismatch_reopen` and deploy `stripe-webhook` as one step. Apply the migration first, then deploy the function immediately.

The function sends `record_stripe_mismatch` a lease argument. Before 0027 that argument does not exist, so every mismatch returns 500 and Stripe retries until the migration is applied. After 0027, a function that omits the lease is treated as not owning the processing row: no alert is written, the webhook returns 500, and Stripe retries for days. A laundry SetupIntent mismatch (`kind = setup`) is lost that way.

## 2. Supabase: schema

```bash
supabase login
supabase link --project-ref <YOUR_PROJECT_REF>   # ref is in your project URL
# DATABASE_URL is the direct connection string. The applier never prints it.
python3 scripts/apply_migs.py --mode apply --check-only   # lists what would run
python3 scripts/apply_migs.py --fail-on-warning           # one transaction per file, records sha256
# optional starter data (demo OC route geometry — no plans, no fake utilization):
psql "$SUPABASE_DB_URL" -f supabase/seed.sql       # or paste seed.sql in the SQL editor
```

Do not use `supabase db push`, the SQL editor, or the Management API SQL endpoint for a file numbered 0013 or higher. They do not write the sha256 row, so `python3 scripts/apply_migs.py --mode verify` then reports that version. The applier needs a direct Postgres connection (host and password from Project Settings → Database). If that port is blocked, run it from a network that allows it. On an existing project, follow the hosted apply runbook in `docs/BACKEND.md`.

**Build 7, before the driver binary is cut:** Apply hosted migrations 0013, 0014, 0015, 0020 before cutting build 7. Otherwise old 33.73,-117.87 stop rows broadcast as real pins.

`0006_impact.sql` inserts the WashHQ depot with null coordinates. Set `lat` and `lng` only after the real address is confirmed. Miles saved stay empty until then.

The migrations create `profiles` (auto-populated on signup via trigger), `routes`,
`orders`, the retail catalog (`retail_products`), RLS policies, and the payment
columns. Migration `0004_charge_after_count.sql` is required before laundry
charges or marketplace checkout will price correctly. Migration
`0005_dispatch_bags.sql` adds stops, bag tags, and the role checks. Legacy `plans` and
`subscriptions` tables are unused; nothing seeds them.

### 2b. Staff roles

Role flags are not editable from the app. After a person signs up, set them in the
SQL editor (service role). A driver only receives stops an admin assigns; WashHQ
intake requires `is_washhq`; the assign screen requires `is_admin`.

```sql
update profiles set is_driver = true where id = '<driver-uuid>';
update profiles set is_washhq = true where id = '<plant-uuid>';
update profiles set is_admin = true where id = '<admin-uuid>';
```

Retail store pickup stops use `retailer_locations` (seeded for the OC pilot).
Change those rows if a store's address is wrong. The driver app's camera scan
needs a dev build (`expo-camera`); typed tags work without it. No new secrets.

---

## 3. Stripe: secrets + deploy functions

Supabase injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY` into Edge Functions automatically. You set the Stripe
keys and the WashHQ secret. There are **no** subscription Price IDs to create.

```bash
supabase secrets set \
  STRIPE_SECRET_KEY=sk_test_xxx \
  STRIPE_WEBHOOK_SECRET=whsec_xxx \
  WASHHQ_FN_SECRET=choose-a-long-random-string

for f in stripe-setup-laundry stripe-record-bag-count stripe-charge-cart stripe-charge-tip stripe-payment-methods stripe-webhook send-push send-backend-alert delete-account; do
  supabase functions deploy $f
done
```

What each one does:

| Function | Role |
|---|---|
| `stripe-setup-laundry` | Schedule flow. SetupIntent, no charge. |
| `stripe-record-bag-count` | After the bag count. Charges the saved card for the ladder ($7 down to $5). |
| `stripe-charge-cart` | Marketplace. Prices come from `retail_products`, not the phone. |
| `stripe-charge-tip` | Driver tip. |
| `stripe-payment-methods` | Saved cards. |
| `stripe-webhook` | Marks an order paid only when the event matches that order. |
| `send-push`, `delete-account` | Push and account deletion. From 0017 on, `send-push` checks `x-push-signature` against the Vault secret `push_dispatch_secret` and refuses every call until that secret exists. Deploy it only in the order in `docs/BACKEND.md`, "Before 0017". |

`stripe-charge-bag` is retired (it returns 410). `stripe-subscribe` and `stripe-portal` are not deployed.

Laundry uses a **SetupIntent**, not a 7-day manual-capture authorization. The count can happen more than a week after the customer schedules, and the amount isn't known until WashHQ counts the bags. A saved card does not expire; the later charge can still be declined, and the function can be retried after the customer updates the card.

The app calls `stripe-setup-laundry` from `apps/consumer/src/lib/payments.ts`. With no Stripe key, the functions return `code: "not_configured"` and the app simulates the schedule so Expo Go still works.

To iterate locally: `supabase functions serve` (reads secrets from `supabase/.env`).

---

### 3b. Stripe webhook (payment truth stays on the server)
1. Stripe Dashboard → Developers → Webhooks → *Add endpoint*.
2. URL: `https://<project-ref>.supabase.co/functions/v1/stripe-webhook`
3. Events: `payment_intent.succeeded` and `setup_intent.succeeded`.
4. Copy the signing secret into `STRIPE_WEBHOOK_SECRET` (step 3) and redeploy `stripe-webhook`.

The function checks the Stripe signature, then marks a laundry order or cart paid only when the PaymentIntent id, amount received, currency (`usd`), and customer match the row the server wrote. A metadata `order_id` on its own is not enough. Customers cannot set `paid` or the PaymentIntent id themselves (migration 0004).

`config.toml` turns JWT verification off for `stripe-webhook` (Stripe has no user JWT), `send-push`, `stripe-record-bag-count`, and `send-backend-alert`. Deploy from this repo so that config is applied.

`send-backend-alert` reads `ALERT_DESTINATION` (`sentry`, `email`, or `none`; unset is `none`), `SENTRY_DSN`, `ALERT_EMAIL_WEBHOOK_URL`, `ALERT_EMAIL_WEBHOOK_TOKEN`, and `ALERT_SIGNING_SECRET`. Store the same signing value in Vault as `alert_signing_secret`. Set `private.alert_dispatch.function_url` to `https://<project-ref>.supabase.co/functions/v1/send-backend-alert`. A blank URL or a missing Vault secret is recorded and the backend-error health check raises. `none` writes a heartbeat and returns `no destination is configured`. Do not commit any of these values.

### 3c. WashHQ bag count
Either set `profiles.is_washhq = true` for a staff login, or call the function with the shared secret:

```bash
curl -X POST "https://<project-ref>.supabase.co/functions/v1/stripe-record-bag-count" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <SUPABASE_ANON_KEY>" \
  -H "x-washhq-secret: $WASHHQ_FN_SECRET" \
  -d '{"orderId":"<orders.id>","bagCount":3}'
```

The response is the charge submission. `orders.paid` flips to true when the webhook verifies it. Recounting an already-paid order does not charge again.

Marketplace prices live in `retail_products`. Change them there; the app's catalog display should be kept in step, but the charge does not trust the phone.

### 3d. Drivers & push
- Driver, WashHQ, and admin flags are set in step 2b. `is_driver` alone does not reveal every order.
- Remote push needs APNs/FCM credentials in the Expo project (`eas credentials`). Until that key exists, the apps stay quiet: token registration is a no-op and `send-push` does not drop the device row. Do not commit the key.
- Tokens are saved after sign-in (and refreshed with the session), and removed on sign-out. The permission prompt is not shown before sign-in.
- Status changes call `send-push` only after this row exists. Before 0017 the function compares `secret` with the `PUSH_FN_SECRET` function secret. From 0017 on, the database signs each call with the Vault secret `push_dispatch_secret` (created in `docs/BACKEND.md`, "Before 0017") and `PUSH_FN_SECRET` is not read. The column is `not null`, so keep a random value in it:

```sql
insert into private.push_dispatch (id, function_url, secret)
values (1, 'https://<project-ref>.supabase.co/functions/v1/send-push', '<random value>')
on conflict (id) do update
  set function_url = excluded.function_url, secret = excluded.secret, updated_at = now();
```
- Optional crash reporting: set `EXPO_PUBLIC_SENTRY_DSN` and `pnpm add @sentry/react-native` in each app.

## 4. EAS: build a dev client

A dev client is required (not Expo Go) because Mapbox, Stripe, Apple auth,
background location, and notifications are native modules.

```bash
cd apps/consumer
eas init                       # creates the EAS project + writes the real projectId
                               # (replaces the placeholder in app.config.ts → extra.eas)

# make the Mapbox secret token available to the build:
eas env:create --name MAPBOX_DOWNLOAD_TOKEN --value sk.xxx --visibility secret

# build:
eas build --profile development --platform ios       # simulator (per eas.json)
# or, for an installable Android dev build:
eas build --profile development --platform android
```

Then repeat in `apps/driver` (its own `eas init` + build).

> **Push notes:** local pickup reminders work on a dev build once permission is
> granted. Remote push needs an APNs key (iOS) / FCM (Android) via `eas credentials`.
> Both apps include the `expo-notifications` plugin. Until that key exists,
> registration and delivery stay a no-op. A new driver build is required before
> TestFlight can show the permission prompt.

---

## 5. Run it

```bash
# from the app folder, after installing the dev build on your device/simulator:
npx expo start --dev-client
```

Open the dev build and scan the QR (or pick the simulator).

---

## 6. Verify each device-only feature

- **Auth** — sign up with email; a `profiles` row appears in Supabase.
- **Stripe** — schedule a pickup → PaymentSheet saves a card (test card `4242 4242 4242 4242`) and nothing is charged yet. Then POST `stripe-record-bag-count` with the order id and a bag count; after the webhook, `orders.paid` is true and `amount_cents` is the ladder (3 bags = 1800).
- **Push** — Profile → Notifications → toggle on → grant permission → a weekly pickup reminder is scheduled.
- **QR bag tags** — Track or Activity → Bag tags → real scannable codes render.
- **Live location** — Driver app → manifest → "Go live"; consumer Track shows the moving marker.
- **Maps** — Mapbox tiles render on Home / Track / manifest (SVG fallback only appears if the token is missing).

---

## 7. One-shot helpers

From the repo root, after filling `.env` and exporting the few values each script
asks for:

```bash
SUPABASE_PROJECT_REF=xxxxx STRIPE_SECRET_KEY=sk_test_xxx ./scripts/setup-backend.sh
APP=consumer PLATFORM=ios MAPBOX_DOWNLOAD_TOKEN=sk.xxx ./scripts/build-dev.sh
```

Each script checks its prerequisites and stops with a clear message if something
is missing — so a missing CLI or key fails loudly instead of half-deploying.
