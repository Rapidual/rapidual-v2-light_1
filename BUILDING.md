# Building & deploying Rapidual

## Prerequisites
```bash
npm i -g eas-cli supabase
pnpm install
```

## 1. Supabase
```bash
supabase start                 # local stack (Postgres, Auth, Storage, Realtime)
supabase db reset              # apply every file in supabase/migrations and seed.sql
# A hosted project: use the ledgered applier, not `supabase db push`.
# See docs/BACKEND.md, "Hosted apply runbook".
DATABASE_URL=... python3 scripts/apply_migs.py --mode apply --check-only

# Deploy the Stripe edge functions + set secrets (see supabase/functions/README.md).
# No subscription Price IDs — laundry is priced in code, retail from retail_products.
supabase secrets set STRIPE_SECRET_KEY=sk_... STRIPE_WEBHOOK_SECRET=whsec_... WASHHQ_FN_SECRET=...
supabase functions deploy stripe-setup-laundry stripe-record-bag-count stripe-retry-laundry stripe-charge-cart stripe-charge-tip stripe-payment-methods stripe-webhook send-push send-backend-alert delete-account
```

## 2. App env
```bash
cp .env.example apps/consumer/.env   # fill Supabase + Mapbox + Stripe publishable
cp .env.example apps/driver/.env     # Supabase + Mapbox
```

## 3. Dev build (unlocks Mapbox, Apple sign-in, camera, Stripe PaymentSheet)
```bash
cd apps/consumer
eas init                              # creates the EAS project, writes projectId
# Build secrets used at native build time:
eas secret:create --name MAPBOX_DOWNLOAD_TOKEN --value sk.<your_secret_download_token>
# Public runtime vars (safe to expose) — set per profile or as EAS env:
eas env:create --name EXPO_PUBLIC_SUPABASE_URL --value https://<ref>.supabase.co --environment development
eas env:create --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <anon> --environment development
eas env:create --name EXPO_PUBLIC_MAPBOX_TOKEN --value pk.<public> --environment development

eas build --profile development --platform ios       # or android
# install the build, then:
pnpm consumer                          # Metro serves into the dev build
```

Same steps in `apps/driver` (no Stripe needed there).

## Profiles
- **development** — dev client, internal distribution, iOS simulator allowed.
- **preview** — internal distribution release build (TestFlight/ad-hoc).
- **production** — store build, auto-incrementing build number.

## Expo Go (no build)
`pnpm consumer` / `pnpm driver` run in Expo Go for email auth, the full UI, the
SVG fallback maps, scheduling (card save is simulated), and library photo capture. The dev
build is only needed for the native modules listed above.
