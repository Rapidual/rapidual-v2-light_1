# UI tests

The app, driven one tap at a time, against a real local Supabase, our real Edge Functions, and a fake Stripe. Nothing here reaches the hosted project, Stripe, Apple, or Expo.

| | Where it runs | When | How long |
|---|---|---|---|
| `ui` in `ci.yml` | The web build, in Chrome | Every pull request | About 8 minutes |
| `iphone.yml` | The iPhone app, on Apple's simulator, with Maestro | Every night, by hand, or when a pull request has the `iphone` label | About an hour and a half. Add 40 minutes when something native changes |

Both play the same files in `maestro/`. A flow that passes in one says the same thing in the other.

## What they cover

| Flow | What it proves |
|---|---|
| `app-opens` | The app starts, and Log in and Reset your password open. It needs no server |
| `customer-sign-up` | Someone new makes an account and can look around |
| `customer-sign-up-return` | The same, using only the keyboard's own buttons. On an iPhone, Return, not a mouse, is what people use |
| `customer-scheduled` | Books a pickup and saves a card. It shows under Upcoming |
| `customer-books-again` | Books a second pickup in the same sitting, and still has the first |
| `driver-pickup` | The driver goes online, takes the route, scans both bags, and finishes |
| `admin-rates` | We set what a stop and a mile pay, without a release |
| `washhq-intake` | WashHQ scans the bags in, counts them, and the card is charged |
| `customer-address` | Removes a saved address, but never one a pickup needs |
| `customer-receipt` | The customer reads that charge and reports a problem |
| `washhq-clean` | WashHQ flags a stain, washes them, and says they're ready to go back |
| `driver-return` | A driver scans them out, brings them back, and finishes the route |
| `customer-door` | A customer saves a gate code, a spot, and laundry choices. The driver already booked and WashHQ get them |
| `customer-again` | A customer rates a store order in one tap, reads its receipt, and puts it all back in the cart |
| `customer-store-help` | A customer reports a missing item, and it lands on the Reports list by name |
| `admin-room` | We send $5 back for a missing item, and close the report |
| `customer-favorite` | A customer saves an item, and it's first in Shop |
| `export-numbers` | An admin downloads the Same-Day orders as a CSV: one line for each finished order, no names, and no file when nothing was measured. Web build only: a phone uses its share sheet |
| `import-items` | An admin adds a product feed from a file: the refused items say why, the photos are copied to our storage, and only the ones with a good photo go on sale. Web build only: Maestro can't pick a file |
| `admin-branch` | An admin checks a new branch line by line, types its hours, and puts it in use |
| `no-signal` | A driver loses signal, does a whole pickup, and all of it reaches the server once there's signal. Web build only: Maestro can't turn an iPhone's signal off |
| `customer-tracks` | The customer sees the driver live on the map, one stop away |
| `driver-earnings` | The driver sees what the day paid, and the guarantee |
| `admin-payroll` | We see the driver's 14 days against the guarantee |
| `customer-ask` | Sends the driver a new gate code, and asks about their laundry |
| `admin-answers` | We answer from the war room, with the order beside the question |
| `admin-building` | We add a building, and someone at its front desk |
| `building-desk` | The front desk takes in two bags and gives them to the resident |
| `admin-money` | A hold is left on a card after the pickup was canceled, and we let it go |
| `admin-switches` | A switch that isn't ready says why. Another goes on, and off, with a record |
| `admin-books` | We set what a wash costs, and see what the finished order made |
| `customer-delivered` | The customer sees it under Done, with Receipt and Reorder, and rates it in one tap |
| `customer-impact` | Reads their impact on Home, with nothing made up |
| `customer-weekly` | Agrees to a pickup every week |
| `customer-weekly-skip` | It books itself two days before, and one tap skips it |
| `customer-weekly-stop` | Stops them in one tap |
| `admin-papers` | We check a driver's license and insurance |
| `driver-incident` | A driver reports an accident, and we hear right away |
| `customer-pickup-now` | Asks for a pickup now, holds the card, and cancels it |
| `customer-shop`, `customer-shop-cancels`, `customer-shop-closed` | Orders from a same-day store with the card held, cancels one, and sees the shop closed after the last order |
| `admin-updates` | The question didn't reach their phone, and we send it again |
| `admin-run` | Buying by branch: one item is found, and a receipt that doesn't add up isn't saved |
| `admin-swap`, `customer-swap`, `admin-buys`, `admin-ready`, `customer-shop-receipt` | We start buying, offer a swap, the customer says yes, we copy the receipt, the card is charged for exactly that, and the driver's stops are made |
| `store-stock` | A store counts stock by barcode, and the app remembers a new one |
| `store-adds` | A store adds a product in one screen, and it's on sale |
| `store-answers` | A store packs that order |
| `admin-review` | An admin opens every list |
| `tester-feedback`, `admin-feedback` | A tester's note goes from any screen to the admin's Reports |
| `admin-codes` | We make a code for a building: 15% off, first pickups only, 50 people |
| `customer-impact-measured` | WashHQ's real address goes in, a route is measured, and Home shows it with no new build |
| `look-around` | Someone in another city sees prices, and that we don't go there, with no account |
| `customer-no-stores` | With no store open, nothing on Home, in Orders, or in the tabs leads to an empty shop |
| `customer-code` | Someone new books their first pickup with it, and the database has the price they saw |
| `customer-delete-account` | Deletes an account with weekly pickups on. They end, and that email can't sign in again |
| Every screen | Opens all of them four times: light, dark at iOS's largest text, light at iOS's largest text, and on an iPhone SE at the largest ordinary text size. It fails on a crash, a screen that never loads, a broken word, or text that's cut off or runs past the edge. A new screen fails until it's in the list |

## Run them

```bash
supabase start -x studio,imgproxy,logflare,vector,supavisor,mailpit,postgres-meta,edge-runtime
node e2e/ui/run.mjs                          # everything
node e2e/ui/run.mjs --only customer-shop     # one flow, and what it needs first
node e2e/ui/run.mjs --screens --pictures     # every screen, with pictures
```

It needs Chrome, `psql`, and `deno`. Results, logs, and a picture of whatever failed go in `ui-results/`. In CI they're the `ui-results` download on the run's page.

## What a phone sees

The web run holds each flow to what an iPhone could do, so most mistakes show up in eight minutes and not ninety:

- **A tap needs the thing on the screen.** A browser scrolls by itself. A phone doesn't, so the flow scrolls first.
- **A button and everything in it is one thing with one label.** Find the button, not the words inside it.
- **A field's own words count as text.** After typing a store's name in search, tap the store by its id.
- **A swipe starts in the middle of what it's given.** So "Swipe to confirm" starts from its knob.

It still can't show everything. The camera closing the app, "Swipe to confirm" going back, and a button with no color were all fine in a browser.

## Without Docker

GitHub's Apple silicon Macs run the simulator well and can't run Docker. So `iphone.yml` starts Supabase on Linux, applies every migration, and copies the empty database over. On the Mac, `e2e/native/start.mjs` runs plain Postgres with Supabase's own sign-in, data, and storage servers beside it. It's up in about five seconds.

What's different there: scheduled jobs are listed and never run, the database's web requests are written down and never sent, and live updates aren't there, so the app relies on asking.

```bash
bash e2e/native/dump.sh /tmp/dump                 # with `supabase start` running
bash e2e/native/servers.sh ~/supabase-native      # on a Mac, once
node e2e/native/start.mjs --dump /tmp/dump --bin ~/supabase-native --work /tmp/supabase
LOCAL_SUPABASE=/tmp/supabase/supabase.json node e2e/ui/run.mjs --ios
```

## Add one

1. Write the flow in `maestro/`. Use only the commands in `e2e/ui/web/run-flow.mjs`. Another one stops the run and names itself.
2. Add it to the list in `e2e/ui/run.mjs`, with the people and rows it needs from `e2e/ui/people.mjs`.
3. A new screen goes in `e2e/ui/web/screens.mjs`.

## What they don't prove

- **Stripe's own card sheet.** Both runs use a stand-in that pays the fake Stripe, because the real sheet talks to Stripe and nobody else. The iPhone run also opens the app once with the real one inside.
- **The camera, Apple Pay, Sign in with Apple, push notifications, and background location.** Those need a real iPhone. `docs/app-store-submission.md` has the list.
- **The map.** The web build draws a plain panel.
