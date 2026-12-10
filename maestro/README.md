# Maestro flows

These flows are not in CI. They drive a simulator build of each app.

Install the [Maestro CLI](https://maestro.mobile.dev/), then boot an iOS simulator with a dev build (Expo Go is enough for the customer flow when Stripe PaymentSheet is absent, because card save is simulated):

```bash
pnpm --filter @rapidual/consumer exec expo run:ios
pnpm --filter @rapidual/driver exec expo run:ios
```

Run one flow:

```bash
maestro test maestro/customer-core.yaml
maestro test maestro/driver-core.yaml
```

## Customer (`com.rapidual.consumer`)

`maestro/customer-core.yaml` signs in, adds or selects an address, picks the first open date, and confirms. It expects the "Pickup scheduled" screen.

Set these in the environment when the build talks to Supabase:

- `MAESTRO_CUSTOMER_EMAIL`
- `MAESTRO_CUSTOMER_PASSWORD`

Deny the location prompt if it appears. The wizard then keeps the Santa Ana fallback and can match an Orange County route. A dev build with a live Stripe publishable key stops on PaymentSheet; use a build without that key, or Expo Go, so the card save is simulated.

## Driver (`com.rapidual.driver`)

`maestro/driver-core.yaml` signs in when the login screen is shown (a build with no Supabase keys skips login and opens the sample day), taps **Go live**, opens Priya's pickup, scans both demo bag tags, confirms the stop, then records the bag count for Alana on the WashHQ desk.

Demo tags, from `apps/driver/src/mock/route.ts`:

- Priya pickup: `RPL-11111111-B1`, `RPL-11111111-B2` (stop id `stop-priya`)
- Alana at the plant: `RPL-22222222-B1`, `RPL-22222222-B2` (order `22222222-2222-4222-8222-222222222222`)

Those ids are the `env` block in `driver-core.yaml`. Edit that block when the build is pointed at a real route. Sign-in uses `MAESTRO_DRIVER_EMAIL` and `MAESTRO_DRIVER_PASSWORD`.

Background location may be denied on the simulator. The flow still taps Go live and continues. The bag-count step asserts the **Start wash** button, which is test id `bag-count-result`.
