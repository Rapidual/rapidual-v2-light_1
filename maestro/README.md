# Maestro flows

Each flow drives the real app on a simulator or phone. They aren't in CI, because CI has no simulator. `__tests__/maestro-flows.test.ts` is, and it fails if a flow uses an id the app no longer has.

Install the [Maestro CLI](https://maestro.mobile.dev/), then build the app onto a booted simulator:

```bash
pnpm --filter @rapidual/consumer exec expo run:ios
maestro test maestro/admin-review.yaml
```

Point the build at a test database. These flows sign in, book, and move real rows.

| Flow | What it does | Needs |
|---|---|---|
| `customer-scheduled.yaml` | Opens booking, picks bags, gets to the confirm button. `-e CONFIRM=yes` books it | A saved address in the service area |
| `customer-pickup-now.yaml` | Opens "Pick up now" and checks the price. `-e REQUEST=yes` asks for a driver, then cancels | The account on the testers list, and an address in a launch ZIP |
| `customer-shop.yaml` | Opens a local store, adds a product, and checks the total. `-e ORDER=yes` places the order, then cancels it | The marketplace on, a store open, and `MAESTRO_STORE` and `MAESTRO_PRODUCT` set to its name and a product's |
| `driver-pickup.yaml` | Goes online, accepts the route, scans two bags, finishes, goes offline | A two-bag pickup assigned for today, and the driver offline |
| `driver-offer.yaml` | Goes online, waits up to 5 minutes for an offer, accepts it, starts driving | "Pick up now" in test mode with this driver listed, and a request from another phone |
| `washhq-intake.yaml` | Scans both bags in and stops before the swipe that charges the card | Run it after `driver-pickup.yaml` |
| `admin-review.yaml` | Opens Assign, Drivers, Stores, and Reports. Changes nothing | An admin account |

Accounts and tags come from the environment: `MAESTRO_CUSTOMER_EMAIL`, `MAESTRO_DRIVER_EMAIL`, `MAESTRO_WASHHQ_EMAIL`, `MAESTRO_ADMIN_EMAIL`, the matching `_PASSWORD` for each, `MAESTRO_BAG_TAG_1`, and `MAESTRO_BAG_TAG_2`.

## Without a simulator

`qa/maestro-web.mjs` runs the same files against a web build. It finds wrong ids and wrong steps. It proves nothing about the camera, Apple Pay, notifications, or gestures on a phone.
