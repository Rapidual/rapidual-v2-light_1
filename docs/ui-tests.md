# UI tests

The app, driven one tap at a time, against a real local Supabase, our real Edge Functions, and a fake Stripe. Nothing here reaches the hosted project, Stripe, Apple, or Expo.

| | Where it runs | When | How long |
|---|---|---|---|
| `ui` in `ci.yml` | The web build, in Chrome | Every pull request | About 8 minutes |
| `iphone.yml` | The iPhone app, on Apple's simulator, with Maestro | Every night, by hand, or when a pull request has the `iphone` label. A pull request checks only that the app builds and opens | Over an hour the first time, less after |

Both play the same files in `maestro/`. A flow that passes in one says the same thing in the other.

## What they cover

| Flow | What it proves |
|---|---|
| `app-opens` | The app starts, and Log in and Reset your password open. It needs no server |
| `customer-sign-up` | Someone new makes an account and can look around |
| `customer-scheduled` | Books a pickup and saves a card. It shows under Upcoming |
| `customer-books-again` | Books a second pickup in the same sitting, and still has the first |
| `driver-pickup` | The driver goes online, takes the route, scans both bags, and finishes |
| `washhq-intake` | WashHQ scans the bags in, counts them, and the card is charged |
| `customer-address` | Removes a saved address, but never one a pickup needs |
| `customer-receipt` | The customer reads that charge and reports a problem |
| `washhq-clean` | WashHQ washes them and marks them clean |
| `driver-return` | A driver scans them out, brings them back, and finishes the route |
| `no-signal` | A driver loses signal, does a whole pickup, and all of it reaches the server once there's signal. Web build only: Maestro can't turn an iPhone's signal off |
| `customer-delivered` | The customer sees it under Done, with Rate, Receipt, and Reorder |
| `customer-pickup-now` | Asks for a pickup now, holds the card, and cancels it |
| `customer-shop` | Orders from a local store, holds the card, and cancels it |
| `customer-gift` | Adds a gift note to a store order |
| `customer-shop-laundry` | Adds from the grid in one tap, sends laundry with it, and both are booked |
| `store-stock` | A store counts stock by barcode, and the app remembers a new one |
| `store-adds` | A store adds a product in one screen, and it's on sale |
| `store-answers` | A store packs that order |
| `admin-review` | An admin opens every list |
| `tester-feedback`, `admin-feedback` | A tester's note goes from any screen to the admin's Reports |
| `customer-delete-account` | Deletes the account, and that email can't sign in again |
| Every screen | Opens all of them twice: light, then dark at iOS's largest text. It fails on a crash, a screen that never loads, a broken word, or text that's cut off or runs past the edge. A new screen fails until it's in the list |

## Run them

```bash
supabase start -x studio,imgproxy,logflare,vector,supavisor,mailpit,postgres-meta,edge-runtime
node e2e/ui/run.mjs                          # everything
node e2e/ui/run.mjs --only customer-shop     # one flow, and what it needs first
node e2e/ui/run.mjs --screens --pictures     # every screen, with pictures
```

It needs Chrome, `psql`, and `deno`. Results, logs, and a picture of whatever failed go in `ui-results/`. In CI they're the `ui-results` download on the run's page.

## Add one

1. Write the flow in `maestro/`. Use only the commands in `e2e/ui/web/run-flow.mjs`. Another one stops the run and names itself.
2. Add it to the list in `e2e/ui/run.mjs`, with the people and rows it needs from `e2e/ui/people.mjs`.
3. A new screen goes in `e2e/ui/web/screens.mjs`.

## What they don't prove

- **Stripe's own card sheet.** The web run uses a stand-in that pays the fake Stripe. The iPhone run stops before the sheet.
- **The camera, Apple Pay, Sign in with Apple, push notifications, and background location.** Those need a real iPhone. `docs/app-store-submission.md` has the list.
- **The map.** The web build draws a plain panel.
