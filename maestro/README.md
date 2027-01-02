# Maestro flows

Each flow drives the real app. CI plays most of them on every pull request against a web build, and every night on an iPhone simulator. [docs/ui-tests.md](../docs/ui-tests.md) says how. `__tests__/maestro-flows.test.ts` fails if a flow uses an id the app no longer has.

Install the [Maestro CLI](https://maestro.mobile.dev/), then build the app onto a booted simulator:

```bash
pnpm --filter @rapidual/consumer exec expo run:ios
maestro test maestro/admin-review.yaml
```

Point the build at a test database. These flows sign in, book, and move real rows.

| Flow | What it does | Needs |
|---|---|---|
| `app-opens.yaml` | Opens the app and its first screens | Nothing |
| `customer-scheduled.yaml` | Opens booking, picks bags, gets to the confirm button. `-e CONFIRM=yes` books it | A saved address in the service area |
| `customer-pickup-now.yaml` | Opens "Pick up now" and checks the price. `-e REQUEST=yes` asks for a driver, then cancels | The account on the testers list, and an address in a launch ZIP |
| `customer-shop.yaml` | Orders from a same-day store. It holds a card | Same-Day Stores on, `MAESTRO_CHAIN`, `MAESTRO_ITEM`, `MAESTRO_ITEM_2` |
| `customer-shop-closed.yaml` | After the last order the shelves say so, and nothing goes in the cart | Same-Day Stores on. The run sets the cutoff itself |
| `customer-shop-cancels.yaml`, `customer-swap.yaml`, `customer-shop-receipt.yaml` | Cancels an order, answers a swap, reads the receipt | `MAESTRO_ORDER` for the last two |
| `admin-swap.yaml`, `admin-buys.yaml`, `admin-ready.yaml` | Our side of the same order | An admin account, `MAESTRO_ORDER` |
| `driver-pickup.yaml` | Goes online, accepts the route, scans two bags, finishes, goes offline | A two-bag pickup assigned for today, and the driver offline |
| `driver-offer.yaml` | Goes online, waits up to 5 minutes for an offer, accepts it, starts driving | "Pick up now" in test mode with this driver listed, and a request from another phone |
| `washhq-intake.yaml` | Scans both bags in and stops before the swipe that charges the card. `-e COUNT=yes` swipes it | Run it after `driver-pickup.yaml` |
| `customer-sign-up.yaml` | Makes an account and looks around | An email nobody has used, and a project that doesn't ask people to confirm it |
| `customer-tracks.yaml` | Watches a driver who is one stop away | A return a driver has accepted, their position, and `delight` with `eta` on |
| `customer-address.yaml` | Removes one saved address, and is refused the one a pickup needs | A booked pickup and a second address |
| `customer-receipt.yaml` | Reads the charge and reports a problem | An order WashHQ has counted |
| `store-answers.yaml` | Says the store has everything in an order | A store account with an order waiting |
| `store-stock.yaml` | Matches a new barcode to a product and counts it | `MAESTRO_PRODUCT`, `MAESTRO_PRODUCT_ID`, and a `MAESTRO_BARCODE` nothing has |
| `tester-feedback.yaml`, `admin-feedback.yaml` | Sends a note, then finds it in Reports | `beta_feedback` on. Run them in that order |
| `customer-delete-account.yaml` | Deletes the account for good | The account `customer-sign-up.yaml` made, with weekly pickups on |
| `customer-weekly.yaml`, `customer-weekly-skip.yaml` | Starts weekly pickups, then skips one that booked itself | `autopilot` on and a saved card. `MAESTRO_DAY` for the second |
| `admin-books.yaml` | Sets costs, and reads the month | `books` on, and a finished order |
| `admin-codes.yaml` | Makes a code for a building | Migration 0131. `MAESTRO_CODE`, one not used before |
| `customer-code.yaml` | Books a first pickup with a code | `partner_codes` on, and an account with an address and no pickups. `MAESTRO_CODE` |
| `admin-updates.yaml` | Sends a failed message again | `order_updates` on, and a failed message. `MAESTRO_KEY` |
| `customer-impact.yaml` | Opens the impact card and its details | `impact_card` on, an account with no shared trips |
| `customer-weekly-stop.yaml` | Stops weekly pickups in one tap | After `customer-weekly.yaml` |
| `admin-papers.yaml` | Types in the dates off a driver's cards | A test driver. `MAESTRO_DRIVER` |
| `driver-incident.yaml` | Reports an accident | `driver_incidents` on, a test account. It tells every admin |
| `customer-ask.yaml` | Changes one order's gate code and asks a question | `order_help` on. `MAESTRO_ORDER` |
| `admin-answers.yaml` | Answers it from the war room | After `customer-ask.yaml`. `MAESTRO_REPORT` |
| `admin-building.yaml` | Adds a building and a person at its desk | `MAESTRO_DESK_EMAIL`, someone with an account |
| `building-desk.yaml` | Takes bags in and hands them over | After `admin-building.yaml`, `building_portal` on. `MAESTRO_STOP` |
| `admin-run.yaml` | Finds an item by branch, and tries a receipt that is off | After `customer-swap.yaml`, `buyer_queue` on. `MAESTRO_ORDER`, `MAESTRO_STORE`, `MAESTRO_ITEM` (a SKU) |
| `admin-money.yaml` | Lets go of a hold nobody needs | `ops_room` and `money_watch` on, test money only. `MAESTRO_HOLD` |
| `admin-room.yaml` | Sends $5 back from the war room and closes the report | After `customer-store-help.yaml`, `ops_room` on, test money only. `MAESTRO_REPORT` |
| `admin-rates.yaml`, `driver-earnings.yaml`, `admin-payroll.yaml` | Sets the rates, then checks what the day paid and the 14 days | `driver_pay` on. The last two after `driver-return.yaml` |
| `washhq-clean.yaml`, `driver-return.yaml`, `customer-delivered.yaml` | Washes the bags, brings them back, and checks the customer sees it | Run them in that order after `washhq-intake.yaml` with `COUNT=yes`. `MAESTRO_ORDER_TAG`, and the return assigned to the driver today |
| `admin-review.yaml` | Opens Assign, Drivers, Stores, and Reports. Changes nothing | An admin account |

Accounts and tags come from the environment: `MAESTRO_CUSTOMER_EMAIL`, `MAESTRO_DRIVER_EMAIL`, `MAESTRO_WASHHQ_EMAIL`, `MAESTRO_ADMIN_EMAIL`, `MAESTRO_NEW_EMAIL`, `MAESTRO_STORE_EMAIL`, the matching `_PASSWORD` for each, `MAESTRO_BAG_TAG_1`, and `MAESTRO_BAG_TAG_2`.

## Without a simulator

`node e2e/ui/run.mjs` plays them against a web build. It proves nothing about the camera, Apple Pay, notifications, or gestures on a phone.
