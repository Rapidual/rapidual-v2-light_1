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

`maestro/driver-core.yaml` signs in, goes online, accepts the route, starts the next stop, scans two bags, swipes to confirm the pickup, then scans both bags in at WashHQ. It stops before the swipe that charges the card.

There is no sample day anymore. It needs a real two-bag laundry pickup assigned for today, and a login with both the driver and WashHQ roles. Set `MAESTRO_DRIVER_EMAIL`, `MAESTRO_DRIVER_PASSWORD`, `MAESTRO_BAG_TAG_1`, and `MAESTRO_BAG_TAG_2`.
