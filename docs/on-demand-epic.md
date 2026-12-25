# On-demand pickup: design

**Approved by the founder on December 23, 2026**, with the defaults in section 16 and the bag prices already in the app ($7, $6.50, $6, $5.50 and $5 at 1, 2, 3, 4 and 5 or more). Until driver classification is settled, on-demand stays behind its switch and no real driver gets an offer.

**Changed on December 24, 2026: 8 AM to 8 PM, in all 21 pilot ZIPs.** This replaces the all-hours, five-ZIP plan. `on_demand_areas` holds the hours, and return trips keep them too. The night fee and night pay are still in the settings, but nothing between 8 AM and 8 PM can reach them. Sections below that work out overnight trips are kept for the numbers.

On-demand becomes the main way to use Rapidual: tap "Pick up now", see the price, get matched with a driver, and track them. Scheduled pickup stays as the second option and runs through the same dispatch system.

The Monday to Friday, 8 AM to 6 PM hours now apply to scheduled pickups only. Closed dates (#92) apply to both.

## 1. Read this first

Five things change the plan. The rest of the document follows from them.

1. **A solo on-demand trip costs more than small orders bring in.** One pickup trip is about 37 minutes and 9.5 miles, or about $19 in driver pay at the rate I recommend. With the approved $14.99 fee and a free scheduled return, a 1-bag order loses about $6 and a 2-bag order about breaks even, before washing. The same orders make money when the pickup is added to a route the driver is already on. Batching is what makes this work. [Section 11](#11-price-pay-and-what-an-order-earns)
2. **There is no card hold today.** The current flow saves a card, then charges after WashHQ counts the bags. That was deliberate, because a scheduled pickup can be more than a week out and card holds expire. On-demand needs a new hold step. Scheduled keeps the current flow. [Section 7](#7-payments)
3. **Pushes are held from 9 PM to 7 AM today.** A customer waiting for a driver at 11 PM would hear nothing until morning. On-demand pushes have to skip quiet hours. [Section 8](#8-push-notifications)
4. **Driver shifts end at midnight today.** Going online after midnight closes the earlier shift, and hours past midnight aren't counted. Overnight driving needs that changed. [Section 5](#5-data-model-and-migrations)
5. **Hours are a staffing question before they're a software one.** 8 AM to 8 PM every day is 84 hours a week, or more than two full-time drivers just to keep one online. The software can't make a driver appear, so it has to be honest when none is there.

## 2. What the customer and driver see

**Customer**

| Step | Screen says | Real data behind it |
| --- | --- | --- |
| Home | "Pick up now" first, "Schedule a pickup" second. Same Home design. | `on_demand_status()` for their address |
| Confirm | Address, bags, how to hand off, how it comes back, and the full price | Server quote. The app never works out a price. |
| Request | "Request pickup · $27.99" | A card hold for exactly that amount |
| Matching | "Finding your driver" | The job is really being offered |
| Matched | Name, photo, vehicle, plate, minutes away | The driver's profile and a Mapbox ETA |
| On the way | Live map | The driver's GPS, sent to this customer only |
| Picked up | Photo and bag count | Scan and proof photo |
| At WashHQ | Counted, then ready | Bag scans |
| Return | Live map again, then a delivery photo | Same as pickup |

**When it can't happen, the app says why.** It never shows an ETA it doesn't have.

| Situation | What the customer sees |
| --- | --- |
| No driver found | "No drivers nearby right now." One tap: the next scheduled slot. If a driver is finishing a trip nearby, also "One may be free in about 25 min", worked out from that trip. |
| Closed date | "Closed today, back tomorrow" and the next open slot. If tomorrow is closed too, it names the real day. |
| Outside the area, or on-demand is off | "Schedule a pickup" becomes the main button. "Pick up now" isn't shown. |

**Driver.** Go online, get an offer, accept, navigate, arrive, scan, photo, swipe, get paid. An offer fills the screen for 20 seconds and shows pickup distance, total minutes, and total pay. Declining never costs the driver anything.

## 3. Job state machine

`jobs.state` is the single source of truth for a laundry order, from request to delivery. One database function, `advance_job()`, is the only thing that can change it. It checks the move is allowed, checks who is asking, writes the change, and adds a row to `job_events`, all in one transaction.

```mermaid
stateDiagram-v2
    [*] --> requested
    requested --> offering: card hold is confirmed
    requested --> accepted: admin assigns
    requested --> expired
    offering --> accepted: a driver wins the offer
    offering --> no_driver: 5 min pass
    no_driver --> offering
    no_driver --> requested: customer picks a slot
    no_driver --> expired: no choice in 30 min
    accepted --> en_route
    accepted --> offering: driver drops the job
    en_route --> arrived
    en_route --> offering: driver drops the job
    arrived --> picked_up: scan and photo
    picked_up --> at_washhq
    at_washhq --> counted
    counted --> ready
    ready --> out_for_delivery: return driver picks up
    out_for_delivery --> delivered: photo
    out_for_delivery --> ready: could not deliver
    delivered --> [*]
    canceled --> [*]
    expired --> [*]
    note right of canceled
      Allowed from requested, offering,
      no_driver, accepted, en_route, arrived.
      Never after picked_up.
    end note
```

| Move | Who can make it | What must be true |
| --- | --- | --- |
| requested → offering | Server | Hold confirmed. For scheduled jobs, the window is near. |
| requested → accepted | Admin | A scheduled job, assigned by hand |
| requested → expired | Server | No confirmed hold after 10 minutes |
| offering → accepted | The driver holding the offer | Offer is open and not expired |
| no_driver → offering, requested, or expired | Customer or server | They keep looking, pick a slot, or don't choose in 30 minutes |
| accepted → en_route → arrived | That driver | They're still assigned. "Arrived" needs GPS within 200 m, or a reason. |
| arrived → picked_up | That driver | Bags scanned or counted, and a proof photo saved |
| picked_up → at_washhq → counted → ready | WashHQ or admin | Every bag has that scan |
| ready → out_for_delivery | The return driver | Return offer accepted, bags scanned out |
| out_for_delivery → delivered | That driver | Proof photo saved |
| any early state → canceled | Customer, admin, or server | Not picked up yet. [Fee rules](#cancellations) apply. |

**The return is offered while the job is `ready`.** Its own dispatch status sits on the return stop, so the customer sees "Ready. Finding a driver" and the job never moves backward.

**Three records of progress exist today** (`orders.stage`, bag custody, and stop status), and they can disagree. This design keeps all three, with one in charge:

- **Bags** stay the evidence. Bag scans are what allow a move, as they do now.
- **Stops** stay what a driver does.
- **`orders.stage`** becomes a copy of `jobs.state`, so TestFlight build 14 and every open PR keep working.

| `jobs.state` | `orders.stage` |
| --- | --- |
| requested, offering, no_driver, accepted | scheduled |
| en_route, arrived | driver_enroute_pickup |
| picked_up | picked_up |
| at_washhq | at_washhq |
| counted | washing |
| ready | quality_check |
| out_for_delivery | driver_enroute_delivery |
| delivered | delivered |
| canceled, expired | No match. These orders are hidden from older apps. |

Today, canceling deletes the order. On-demand cancels are kept, because a hold, a fee, or a driver's pay may depend on them.

## 4. Dispatch

One driver is offered a job at a time.

```mermaid
sequenceDiagram
    participant C as Customer app
    participant DB as Postgres
    participant A as Driver A
    participant B as Driver B
    C->>DB: Request, hold confirmed
    DB->>DB: dispatch_tick(), every 5 s: who is online, near, and able?
    DB-->>A: Offer, 20 s (live update and urgent push)
    Note over A: No answer
    DB->>DB: Offer expires on the server's clock
    DB-->>B: Offer
    B->>DB: accept_offer()
    DB->>DB: The order and its stops are made for driver B
    DB-->>C: Matched: name, photo, vehicle
```

**How this differs from the first design.** The whole search runs in the database. There is no `dispatch-job` function to call, so a search never waits on another company's server. Drivers are ranked by estimated minutes (straight-line distance, times 1.3 for real streets, at 22 mph). That's good enough to put them in order and to set pay. It is never shown to a customer as an ETA. The customer screens show distance ("0.7 mi away") until there is a real ETA from Mapbox.

**Who can get an offer.** The driver is online, sent a location in the last 90 seconds, has room for the bags, has no other open offer, and hasn't already passed on this job.

**Search area.** 3 miles, then 6, then 10. PostGIS finds the drivers. The circle grows every 30 seconds.

**Ranking.** Fewest *added* minutes wins. For a free driver, that's the drive to the customer. For a driver already on a route, it's how much longer the route gets. A driver passing the customer's street beats a closer driver who would have to turn around, which is how batching happens on its own.

**Batching rules.** A driver on a route gets the offer only if:

- it adds 10 minutes or less before their next stop
- there's room for the bags (40 in all)

Checking every promised window on the rest of the route is not built yet. The 10-minute limit is the stand-in.

**Exactly one driver wins.** `accept_offer()` locks the job, then checks that the offer is open, belongs to this driver, and hasn't passed its expiry on the server's clock. Database rules back that up: one open offer per job, one per driver, and one accepted offer per trip. Tapping twice, or retrying after losing signal, returns the same answer.

**The server ends offers, not the phone.** A job runs every 5 seconds and expires them. The countdown on the phone is only a picture of the server's time. A driver who taps at second 21 gets "This one's gone". Worst case, the next driver is asked 25 seconds after the first.

**A driver who goes silent.** After 6 minutes with no location, before pickup, the job goes to someone else. After pickup it never moves on its own, because that driver has the bags.

**Scheduled pickups.** Same tables, same offers. An admin assigns them, as today. Offering them to drivers automatically is not built yet.

**If nobody takes it.** After 5 minutes the job becomes `no_driver` and the customer chooses. The hold is released if they cancel, switch to a scheduled slot, or don't choose within 30 minutes. A switch to a slot saves the card instead, and charges after the count.

## 5. Data model and migrations

| Migration | Adds | Built |
| --- | --- | --- |
| `0055_on_demand_jobs` | `jobs`, `job_events`, the state machine, `on_demand_areas`, `on_demand_status()`, fee and pay settings | Yes |
| `0056_driver_presence` | PostGIS, `driver_locations`, `heartbeat()`, shifts that can cross midnight | Yes |
| `0057_dispatch` | `job_offers`, `accept_offer()`, `decline_offer()`, `drop_job()`, `arrive_at_job()`, `dispatch_tick()` | Yes |
| `0058_job_payments` | `job_charges`: the hold, the difference, and giving holds back | Yes |
| `0059_driver_trips` | `my_trips()`, `can_take_offers()`, `no_bags_at_door()` | Yes |
| `0060_admin_metrics` | `business_metrics()`, `on_demand_board()`, and the switches | Yes |

**Jobs follow the bags.** The first design had jobs write the order's stage. The order's stage already comes from bag scans and stops, so a second writer could disagree with it. Jobs follow that evidence instead, and every step is written to `job_events`.

**An on-demand order is made when a driver accepts,** not when the customer asks. A request nobody takes never becomes an order, a route stop, or a bag tag.

**`jobs`:** `order_id` (one each), `mode` (`on_demand` or `scheduled`), `state`, `return_mode` (`on_demand` or `scheduled`), `return_window`, `handoff` (`in_person` or `leave_at_door`), `instructions`, `quoted_cents`, `client_request_id` (unique for each customer, so a double tap makes one job).

**`job_events`:** `job_id`, `from_state`, `to_state`, `actor`, `reason`, `at`. Nobody can edit or delete a row. Same rule as custody photos.

**`job_offers`:** `job_id`, `leg` (`pickup` or `return`), `driver_id`, `state` (`open`, `accepted`, `declined`, `expired`, `withdrawn`, `dropped`), `expires_at`, `pay_cents`, `added_minutes`, `added_miles`. Why each search picked who it picked is kept in `private.dispatch_log`.

**`driver_locations`:** one row per driver, overwritten each time. It's the current position, not a history. It's deleted when they go offline.

**Who can see what**

- A customer sees their own job, and the driver's position only while that driver is heading to them or carrying their bags.
- A driver sees the street and distance in an offer. The full address, name, and instructions appear after they accept.
- Only the server writes to `jobs`, `job_offers`, and `job_events`.

Today, a driver's position goes to a channel shared by every customer with an active stop on that route. On-demand uses one private channel for each job.

I tested two assumptions on a local database: PostGIS installs outside the public schema and the full SQL suite still passes, including the check that no public view exposes private data. A 5-second scheduled job also runs on time.

## 6. Server functions

| Function | New? | Called by | Does |
| --- | --- | --- | --- |
| `quote-laundry` | Extended (#76) | Customer | Adds the on-demand price, so the price shown and the price held come from one place |
| `request-pickup` | New | Customer | Checks area and hours, creates the job, starts the hold |
| `job-eta` | Phase 3 | Database | Gets a Mapbox ETA, with the limits below |
| `cancel-job` | New | Customer, admin, database | Releases the hold or takes the fee |
| `stripe-record-bag-count` | Extended | WashHQ | Charges the hold after the count |
| `stripe-webhook` | Extended | Stripe | Handles holds being confirmed, canceled, or expiring |
| `send-push` | Extended | Database | Sends on-demand pushes at night, and urgent driver offers |

Accepting and declining are database calls, not functions, so there's no extra step to lose a race in. Calls from the database are signed the same way as #82 and #89.

**ETA limits.** An ETA is refreshed when the driver has moved half a mile or 60 seconds have passed, and never more than 20 times a trip. Between refreshes the app counts down. If Mapbox is down, the app shows the map without minutes.

## 7. Payments

**On-demand**

1. The customer sees the full price and taps Request.
2. `request-pickup` creates a payment that only holds the money, for exactly the price shown. The customer confirms it in the app, so any bank check happens while they're there.
3. Dispatch starts only after the hold is confirmed.
4. WashHQ counts the bags. `stripe-record-bag-count` then does one of these:

| The count says | What happens | Customer sees |
| --- | --- | --- |
| Same as booked | Charge the hold | One charge, the price they saw |
| Fewer bags | Charge less. The rest of the hold is released. | One smaller charge |
| More bags | Charge the hold, then charge only the difference | "WashHQ counted 3 bags, not 2. $5.00 more." Two lines, one receipt. |
| More bags, and the second charge fails | The hold is still paid. The difference goes to the existing "Payment needed" flow. | Bags still come back |

I chose "hold plus difference" over canceling the hold and charging again. If the new charge fails, the first money is already safe.

**Holds have their own table, `job_charges`.** The first design put them in the existing `payments` ledger. That ledger belongs to an order, and a hold exists before there is one. So `payments` stays exactly as it was for scheduled orders, and the database refuses to use it for an on-demand one. One rule decides every charge: what's due is the total minus what's already been taken.

**How long a hold lasts.** Stripe lists 7 days for a card payment the customer confirms online, and gives the exact deadline on each charge as `capture_before` ([Stripe](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method)). Counting should happen within a day. Every minute, a check raises a backend alert when a hold has less than 48 hours left and its bags aren't counted. If a hold does run out, the saved card is charged instead.

**Every Stripe call has a fixed key**, so a retry can't charge twice: `hold:<job>`, `capture:<job>`, `difference:<charge>`, `confirm:<charge>`, `cancel-fee:<job>`, `release:<job>`. The webhook keeps the claim, lease, and mismatch rules from #31 and #45.

**Scheduled pickups don't change.** They still save a card and charge after the count.

**Needs you.** The Stripe webhook sends us two event types today. Holds need one more: `payment_intent.amount_capturable_updated`. The app also tells us itself, so a missed event doesn't lose a pickup. Adding it is a Stripe dashboard change, so you'd make it, in test mode first. The old webhooks stay on.

### Cancellations

| When | Default |
| --- | --- |
| Before a driver accepts, or up to 2 minutes after | Free. The hold is released. |
| Later than that, before pickup | $6. All of it goes to the driver. |
| Driver waited 5 minutes and no bags were out | $10. All of it goes to the driver. |
| We cancel, or no driver was found | Free |

The fee comes out of the hold, and Stripe releases the rest. The customer sees the fee before they confirm the cancel.

## 8. Push notifications

| Moment | Customer push |
| --- | --- |
| Matched | "Alex is on the way. About 9 min." |
| Arrived | "Your driver is here." |
| Picked up | "2 bags picked up. See the photo." |
| Counted | The existing counted-and-charged push (#77, #94) |
| Ready | "Your laundry is ready. Finding a driver." |
| Out for delivery | "On the way back. About 14 min." |
| Delivered | "Delivered. See the photo." |
| No driver | "No drivers nearby right now. See your options." |

Pushes about a live job send at any hour. Everything else keeps quiet hours.

**Driver offers** arrive two ways at once: over the live connection when the app is open, and as an urgent push. Expo describes its push delivery as best effort ([Expo](https://docs.expo.dev/push-notifications/faq/)), so a missed push counts as a timeout and never blocks the job. On iPhone, urgent pushes can break through Focus modes, but the app needs Apple's time-sensitive setting, which means a new driver build.

## 9. Night and contactless

- "Leave at door" is a choice for pickup and return. It's the default from 9 PM to 7 AM.
- The app tells the customer what to do: bags closed, tagged, by the door, and what the driver will photograph.
- The driver can't finish either stop without a photo. Photos stay append-only (#73).
- If the bags aren't there, the driver taps "I can't find the bags", adds a photo, and waits 5 minutes while the customer gets a push.
- **Night drop at WashHQ needs a real process:** a locked place, a scan, and a photo. Until then a night driver has nowhere to leave the bags. See question 1.

## 10. Turning it on, watching it, and rolling out

**The switch.** `on_demand_areas` has a row for each ZIP: on or off, hours, search distance, and the oldest app build allowed. `on_demand_status(address)` answers in one call: open or not, why, and when it opens next. It also reads the closed dates from #92. Changing a row takes effect right away, with no app build. One master switch turns everything off, and jobs already under way still finish.

**Admin live board** in the driver app: open jobs by state, online drivers, unmatched requests, and jobs that have sat too long.

| Alert | Default |
| --- | --- |
| Request unmatched | 3 minutes |
| Driver silent before pickup | 3 minutes |
| Bags picked up but not at WashHQ | 90 minutes |
| Ready but no return driver | 20 minutes |
| Hold ending without a count | 48 hours left |

**Dispatch log.** Every decision records the drivers considered, their added minutes, who was picked, and why others weren't. It holds ids, never names or addresses.

| Number | Meaning |
| --- | --- |
| Time to match | Hold confirmed to accepted. Median and slowest 10%. |
| Acceptance rate | Offers accepted, out of offers that ended |
| Unmatched rate | Requests that reached `no_driver`, out of all requests |
| Batch rate | Trips added to a route already under way |

**Rollout.** Each step needs the one before it to hold.

| Step | Who | Move on when |
| --- | --- | --- |
| 1. Off | Nobody. Code is live, switch is off. | Tests pass, and a full run works in Stripe test mode |
| 2. Staff | An allowlist of our own accounts, real drivers | 20 trips with no wrong charge and no lost bag |
| 3. Open | All 21 pilot ZIPs, 8 AM to 8 PM, only when a driver is scheduled | Unmatched under 10%, median match under 3 minutes, for 2 weeks |

## 11. Price, pay, and what an order earns

These are estimates from assumptions, not results. **They leave out washing, supplies, and support, because I don't have those costs.**

Assumed solo trip: 12 minutes to the customer, 4 at the door, 18 to WashHQ, 3 to drop off. That's 37 minutes and 9.5 miles. Assumed batched trip: 12 added minutes and 2 added miles.

**Driver pay I recommend:** $2.50, plus $0.35 a minute and $0.40 a mile, with an $8 minimum. A solo trip pays **$19.25**. A batched trip pays **$8.00**. Tips are extra and go entirely to the driver.

**What's left after driver pay and card fees, before washing.** Bag prices are the ladder in the app. The on-demand fee is $14.99 a trip.

| Bags | Pickup alone, free scheduled return (the default) | Pickup added to a route, free scheduled return | On-demand both ways, both alone | The default, 10 PM to 6 AM |
| --- | --- | --- | --- | --- |
| 1 | **−$6.20** (customer pays $21.99) | $5.05 ($21.99) | −$2.89 ($36.98) | −$4.34 ($26.99) |
| 2 | **−$0.37** ($27.99) | $10.88 ($27.99) | $2.93 ($42.98) | $1.48 ($32.99) |
| 3 | $4.48 ($32.99) | $15.73 ($32.99) | $7.79 ($47.98) | $6.34 ($37.99) |
| 4 | $8.37 ($36.99) | $19.62 ($36.99) | $11.67 ($51.98) | $10.22 ($41.99) |
| 5 | $11.28 ($39.99) | $22.53 ($39.99) | $14.59 ($54.98) | $13.14 ($44.99) |

**Defaults that don't work on their own with these prices:**

1. **Free scheduled return, when the pickup was a trip of its own.** One bag loses $6.20 and two lose $0.37, before you wash anything. Three to five bags leave $1.49 to $2.26 a bag, so they only pay if washing costs less than that.
2. **$14.99 a trip for one bag.** It would take a fee of $21.38 to break even on a 1-bag pickup alone. For two bags it's $15.38.

**Defaults that hold:** the $5 night fee covers the $3 night bonus. The $6 and $10 cancel fees go to the driver, and cost Rapidual about $0.47 and $0.59 in card fees each time.

**What fixes it without touching the bag prices.** Pick one before customers see on-demand:

- **A 2-bag minimum for on-demand, and offer these jobs to drivers already on a route first.** This is my recommendation. One bag can still be scheduled.
- Raise the on-demand fee to $21.99.
- Accept the loss on small orders while it's a few a day, and watch it.

I'm building the minimum as a setting, set to 1 bag, which is the approved rule. Changing it takes one line and no app release.

**Batching decides this.** The share of pickups that can be trips of their own before an average order loses money:

| Washing cost for a bag | 1 bag | 2 bags | 3 bags | 4 bags | 5 bags |
| --- | --- | --- | --- | --- | --- |
| $1 | 36% | 79% | all | all | all |
| $2 | 27% | 61% | 87% | all | all |
| $3 | 18% | 43% | 60% | 68% | 67% |

The three washing costs are examples. I don't have yours.

**Scheduled orders need a different pay rule.** If each stop on a scheduled route also paid the $8 minimum, a scheduled 1-bag order would lose $9.50 and a 2-bag order $3.68, because there's no trip fee. So the per-trip pay above is for on-demand trips only. Scheduled routes need pay by the route or the hour, and that rate is still open.

## 12. Running costs

For each order I assumed 40 ETA requests, 60 Matrix lookups, about 800 live messages, and 60 function calls.

| Orders a month | Mapbox | Live messages over the plan | Per order |
| --- | --- | --- | --- |
| 300 | $0 | $0 | $0 |
| 1,000 | $0 | $0 | $0 |
| 3,000 | $200 | $0 | $0.07 |
| 10,000 | $1,560 | $7.50 | $0.16 |

- **Mapbox:** the first 100,000 Directions requests and 100,000 Matrix lookups a month are free, then $2.00 per 1,000 ([pricing](https://www.mapbox.com/pricing/)). Maps in the app are free up to 25,000 monthly users.
- **Supabase:** the Pro plan includes 5 million live messages and 500 connections at once, then $2.50 per million messages and $10 per 1,000 connections ([pricing](https://supabase.com/docs/guides/realtime/pricing)). Every open app uses a connection, so the 500 limit comes first.
- **Stripe:** 2.9% + 30¢ for each successful online card payment ([pricing](https://stripe.com/pricing)). A "difference" charge adds a second 30¢. I didn't find a fee for a hold that's released. Confirm that on your account.

## 13. Risks

| Risk | What we do |
| --- | --- |
| Not enough drivers, so requests go unmatched | Turn on by hour, only when drivers are scheduled. Always offer the next slot. |
| Solo trips lose money | Charge a fee for each trip, make scheduled return the default, watch batch rate |
| **Driver classification.** Offering drivers on-demand jobs through an app may bring Rapidual under California's Prop 22 rules | See below. Get a lawyer before step 2. |
| Drivers' own car insurance may not cover paid delivery | Ask an insurance broker before step 2 |
| Night safety for drivers and customers | Leave-at-door default, photos, support line, admin alerts |
| iPhone stops the driver app in the background | Test on real phones in Phase 2 before any customer sees it. Fall back to urgent pushes. |
| Drivers turn down background location | Explain why first, then ask. Without it, the app must stay open to get offers, and it says so. |
| Older apps show canceled on-demand orders | Hidden from them. On-demand needs a minimum build. |

**Prop 22, in short.** I'm not a lawyer, and this needs one.

- The law covers a company whose app arranges deliveries on demand, where couriers can accept or decline each one. It defines a delivery as picking up any item from any place and delivering it ([section 7463](https://california.public.law/codes/business_and_professions_code_section_7463)). Laundry pickups may fit.
- If it applies, drivers must earn at least 120% of minimum wage for the time from accepting to finishing, plus an amount for each mile. California's minimum wage is $17.40 from January 1, 2027 ([state announcement](https://www.gov.ca.gov/2026/07/31/governor-newsom-announces-california-will-raise-statewide-minimum-wage/)), so that's $20.88 an hour. The 2026 mileage rate is $0.37 ([State Treasurer](https://www.treasurer.ca.gov/prop-22)). I didn't find a 2027 rate.
- The solo trip above has a floor of $16.39. The pay I recommend is $19.25.
- There are other duties, such as insurance and training.
- The design already lets drivers decline without penalty, and records the time from accept to finish.

## 14. Tests

| Area | What must be proven |
| --- | --- |
| State machine | Every allowed move works, and every other move is refused, for each role. Each move leaves exactly one audit row. |
| Accept race | 50 drivers accept at the same moment, 200 times. One winner every time. |
| Expiry | Accepting at 19.9 seconds works. At 20.1 it doesn't, even if the phone's clock is wrong. |
| Retries | The same accept, cancel, count, or request twice gives one result |
| Payments | Same, fewer, and more bags. A failed difference. An expired hold. A cancel that races an accept. Never two holds, never a charge without a job. |
| Batching | Never over capacity. Never breaks a promised window. |
| Honesty | No ETA without a fresh GPS fix. No driver card without an accepted offer. |
| Old apps | Build 14 still works with the switch on and off |

## 15. Phases

| Phase | Delivers | Shippable because |
| --- | --- | --- |
| 1a. Jobs and presence | `0055`, `0056`. Scheduled orders get jobs too. | Nothing visible changes |
| 1b. Dispatch | `0057` | The switch is off |
| 1c. Payments | `0058`, holds, cancel, webhook | The switch is off |
| 2. Driver app (built, off) | Offers, active job, background location, pay | Scheduled jobs use it first |
| 3. Customer app (built, off) | Pick up now, matching, tracking, no-driver, return choice | The switch is off |
| 4. Operations (built, off) | Live board, alerts, metrics, rollout | Admin only |

1a and 1b are one PR. Payments are their own.

**Phase 1 builds on release 1.0 (#109)**, so it merges after that.

## 16. Questions for the founder

Approved with these defaults on December 23, 2026.

1. **Does WashHQ run at night, and on weekends?**
   Default: no to both. Pickups happen 8 AM to 8 PM, washing starts at 7 AM on weekdays, and the promise is **"Ready by 6 PM the next weekday"**. A Friday night pickup is ready Monday. Tighten it after 100 measured orders. This needs a locked night drop at WashHQ.
2. **What does on-demand cost?**
   Default: today's bag prices, plus **$14.99 for each on-demand trip**. Scheduled return is free, on weekdays. (The $5 night fee was approved too, and never applies at these hours.)
3. **What do drivers earn?**
   Default: **$2.50 + $0.35 a minute + $0.40 a mile, $8 minimum**, shown before they accept. Same for pickups and returns. (The $3 night pay never applies at these hours.)
4. **Where do we start?**
   Decided December 24: **all 21 pilot ZIPs, 8 AM to 8 PM.**
5. **What does a late cancel cost?**
   Default: free until 2 minutes after a driver accepts, then **$6**. **$10** if the driver waited 5 minutes. All of it goes to the driver.

Still open:

6. **How many drivers can you commit, and for which hours?** Open a ZIP only when one is online.
7. **What does it cost to wash one bag?** Without it I can't say whether an order makes money.
8. **Who is your lawyer for driver classification?** This should be settled before real drivers take real offers.
9. **On-demand minimum.** One bag loses money when the pickup is its own trip ([section 11](#11-price-pay-and-what-an-order-earns)). I recommend a 2-bag minimum. Built as a setting, and set to 1 bag until you say.
10. **Pay for scheduled routes.** By the hour or by the route? I recommend by the hour, at or above $20.88, until you know how many stops an hour a driver makes.
