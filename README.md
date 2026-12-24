# Rapidual — Consumer App (MVP)

The dual-purpose last-mile platform. **Rapid + Dual**: one driver runs laundry
pickup and return together with retail deliveries on the same Orange County routes.
Laundry is per bag. Retail is a marketplace checkout. There are no subscriptions.

This monorepo contains the **Consumer App** (iOS / Android / Web).

## Pricing model

**Per-bag, no subscription.** Introductory rate of **$7 / bag**, stepping down by
$0.50 per bag to a **$5** floor at 5+ bags (wash · dry · fold, pickup + return
included). Pickup and return are included in the bag price. Customers are **not charged when they
schedule**. Scheduling saves a card (`stripe-setup-laundry`, a SetupIntent).
WashHQ counts the bags that actually went out and `stripe-record-bag-count`
charges that ladder amount. The webhook marks the order paid only after the
PaymentIntent matches the order's amount and customer.

There are no plans and no recurring billing. `stripe-subscribe` and `stripe-portal`
do not exist. `stripe-charge-bag` no longer creates a charge.


## Stack
- **Expo SDK 56** (React Native 0.85, React 19) — New Architecture, Expo Router (SDK-aligned)
- **Supabase** — Auth, Postgres, Realtime, Storage (chain-of-custody photos)
- **Mapbox GL** (`@rnmapbox/maps`) — maps + live driver tracking *(requires a dev build, not Expo Go)*
- **NativeWind v4** (Tailwind) — premium dark-navy + orange theme
- **Zustand** — client state
- **Stripe** — saved card for laundry (charged after the bag count) and marketplace checkout
- **TypeScript** everywhere, **pnpm** workspaces + **Turborepo**

## Layout
```
apps/consumer            # consumer React Native app (Expo Router)
apps/driver              # driver / ops app (Expo Router) — shares the data model
packages/shared          # domain types shared across both apps + engine
packages/ui              # design-system primitives (Button, Screen, Text…)
packages/utils           # pure helpers (currency, dates, formatting)
packages/logistics-engine# stub for multi-purpose / dual-load routing
supabase/                # config, migrations, seed (demo OC route geometry)
backend/                 # reserved for edge functions / server logic
```

## Quick start
```bash
pnpm install
cp .env.example apps/consumer/.env        # fill in keys
pnpm --filter @rapidual/consumer exec expo install --fix   # reconcile to SDK 56
pnpm consumer                              # start Metro
```

> Mapbox and Stripe native modules need a **dev build** (`eas build --profile development`
> or `npx expo run:ios`). Auth, Supabase, and the full UI run in Expo Go.

Run the driver app instead with `pnpm driver`.

### Database
```bash
supabase start          # local stack
supabase db reset       # applies every file in supabase/migrations + seed.sql (demo OC route geometry)
```

## MVP status

Consumer app, all six deliverables built:

1. ✅ Monorepo + Expo/Supabase config + brand theme + OC seed data
2. ✅ Auth — email + Apple (native) + Google (PKCE), session bootstrap + route guard, onboarding
3. ✅ Home — Mapbox map (auto SVG fallback in Expo Go), nearby-route matching, quick actions, per-bag pricing
4. ✅ Schedule pickup — 5-step wizard (address → date → bags → preferences → review) writing an order
5. ✅ Tracking — live driver map, 9-stage chain-of-custody timeline, photo capture → Storage, Realtime
6. ✅ Payments — card saved at schedule, bag charge after the WashHQ count, marketplace checkout

### Stubbed / needs a backend to go fully live
- **Stripe** — `src/lib/payments.ts` calls the edge functions and falls back to a simulated success when Stripe or the backend is absent.
- **Geocoding** — new addresses use device coords; add a geocoder for real lat/lng.
- **Order persistence** — scheduling saves the pickup address, then the order. Offline, the wizard keeps the order on the device.
- **Closed-Loop Commerce** — `WardrobeItem` type + seed exist; the wardrobe UI is a future surface.

### Runs in Expo Go vs. dev build
- **Expo Go:** auth (email), all navigation/UI, SVG fallback maps, scheduling (card save simulated), photo-from-library.
- **Dev build (required for):** live Mapbox maps, Apple sign-in, camera capture, Stripe PaymentSheet.


## Driver app (`apps/driver`)

One ops app, three desks. The signed-in profile decides which desks appear
(`is_driver`, `is_washhq`, `is_admin`). With no Supabase keys the app opens a
sample Orange County day and a desk switcher, so the route, intake, and
assignment screens still run.

- **Route** — today's stops assigned to this driver, in order: laundry pickups,
  laundry returns, retail store pickups, and retail drop-offs. Stop detail
  navigates, takes the existing custody photo, scans bag QR codes (`expo-camera`,
  with a typed tag when the camera isn't available), and can mark a no-show,
  wrong bag count, or damage.
- **WashHQ** — scan bags in, record the count (calls `stripe-record-bag-count`),
  and move bags through washing and ready.
- **Assign** — an admin places stops on a driver for today. This is not route
  optimization; that comes later.

A driver only sees stops assigned to them. Bag custody is the source of truth.
`orders.stage` is derived from the slowest bag, and the consumer tracking
timeline already renders that stage. Custody photos still upload to
`custody-photos`.

## Live driver location (Realtime broadcast)

The driver app publishes its position on a per-route **private** broadcast
channel (`route:{routeId}`); the consumer's tracking screen subscribes and moves
the van marker live, showing a "Live GPS" badge + live ETA. Contract lives in
`@rapidual/shared` (`driverChannel`, `DRIVER_LOCATION_EVENT`,
`DriverLocationPayload`). Both apps set `config.private: true` and send the
user access token. Realtime Authorization on `realtime.messages` lets only the
assigned driver publish, and only that driver, customers with an active stop
on the route, and admin or WashHQ staff receive. Order stage (`order-{orderId}`) and bag tags (`bags-{orderId}`) are private
broadcasts published by database triggers. postgres_changes does not arrive on
a private channel after public access is turned off. The customer, an assigned
driver, and admin or WashHQ staff can join. Direct reads of `orders` and
`bags` stay behind those tables' RLS. The apps do not publish on those topics. After migration `0008` is applied, turn off **Allow public
access** under Realtime → Settings so a client that omits `private: true` is
rejected. With no driver online, or if the join is denied, the consumer falls
back to the local motion simulation.

## Closed-Loop Commerce (wardrobe)

`apps/consumer` — a wardrobe surface (`app/wardrobe.tsx` + a Home teaser) that
ranks recommendations against the member's wash profile (`rankForProfile`) and
frames them as riding the **same route** as their next laundry delivery. Reads
`wardrobe_items` from Supabase with a mock fallback. "Add to next delivery" is a
stub pending the commerce/Stripe wiring.

## Tests & CI

```bash
pnpm lint                              # ESLint 9 flat config in both apps
pnpm typecheck                         # turbo: shared packages and both apps
pnpm test                              # vitest, including payment rules
pnpm --filter @rapidual/consumer test  # Jest smoke tests for the consumer app
pnpm --filter @rapidual/driver test    # Jest tests for the driver app
supabase test db --local               # pgTAP in supabase/tests (local database only)
pnpm e2e                               # hosted Supabase + Stripe test mode; see e2e/README.md
maestro test maestro/customer-core.yaml
maestro test maestro/driver-core.yaml  # simulator builds; see maestro/README.md
```

`.github/workflows/ci.yml` runs lint, typecheck, Vitest, and the consumer Jest smoke tests on every pull request. A pgTAP job starts a local database and does not link the hosted project. The hosted e2e job runs the same script nightly (`15 7 * * *` UTC) and on pull requests, and skips with a notice when its secrets are absent. Maestro is not in CI.

## Live driver location tracking

`apps/driver/src/lib/location.ts` provides a foreground `useDriverPosition()`
(GPS for the map marker) plus a **background task** (`expo-task-manager` +
`expo-location`) that keeps broadcasting the van's position while the app is
backgrounded. The manifest has a "Go live · share location" toggle. Requires a
dev build (background location + foreground service).

## Payments (saved card, then charge after the count)

- Scheduling (`src/lib/payments.ts`) opens **PaymentSheet** in setup mode via
  `stripe-setup-laundry`. No laundry charge is created at schedule time.
- After WashHQ records the bag count, `stripe-record-bag-count` charges the
  saved card for the server-side ladder. The webhook sets `paid` only when the
  PaymentIntent matches that order's amount and Stripe customer.
- Marketplace checkout (`stripe-charge-cart`) prices every line from
  `retail_products`. Client prices are ignored.
- `StripeProvider` is mounted via `StripeGate`, which no-ops in Expo Go so the
  app still boots; schedule, cart, and tips simulate when Stripe is not configured.

## App smoke tests (Jest + RNTL)

`apps/consumer` has React Native Testing Library smoke tests (UI primitives + the Welcome screen) under `__tests__/`, with native + Supabase
modules mocked in `jest.setup.js`.

```bash
pnpm --filter @rapidual/consumer test
```

These need the full Expo/RN toolchain installed (they don't run in the
package-only Vitest pass).


## Features ported from the original Rapidual app

Brought the original prototype's feature set into this codebase:

- **Retail Marketplace** (`(tabs)/marketplace`) — "shop multiple stores without multiple apps": search, category chips, featured deals, retailer cards with ratings/ETA/min-order, and link/unlink retail accounts.
- **Activity** (`(tabs)/activity`) — orders across In Progress / Upcoming / Completed, mixing laundry + retail; laundry orders deep-link to tracking (in progress) or rating (completed).
- **Rapid Points loyalty** (`rewards`) — points balance, tier ladder (Bronze→Platinum) with progress to next, "How to Earn Points", and a redeemable rewards catalog (state in `store/loyalty.ts`).
- **Refer Friends** (`refer`) — referral code with copy + native Share, friends-referred / points-earned stats, and how-it-works.
- **In-app Chat** (`chat`) — driver/support thread with quick-reply chips and simulated canned responses.
- **Ratings** (`rate/[id]`) — rate driver + experience with optional comments, "Submit Rating & Earn 50 Points" (credits the loyalty store).
- **Promo codes** — applied on the schedule review step (try `WELCOME15`, `RAPID15`, `FREEDEL`), plus a "you'll earn ~N Rapid Points" line; orders credit points on confirm.

Tab bar is now **Home · Shop · Activity · Profile**; Schedule and Track are pushed flows. Like the original (a Bolt prototype), these screens run on mock/local state and integrate with the live pieces already built (Supabase, Mapbox, Stripe, the optimizer).
