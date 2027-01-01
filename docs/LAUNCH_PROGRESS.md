# Launch progress report

Updated December 31, 2026. To resume, say **"Continue from the Launch progress report."**

**Where it stands.** Main is live on the hosted server at migration 0141 and in TestFlight as 1.2.0 (21). The first real laundry pilot ran today. The running list, with what needs Thomas, is in the comments on [#91](https://github.com/Rapidual/rapidual-v2-light_1/pull/91).

**Open, each on its own:** #255 no laundry products in the Shop (migration 0142), #256 Privacy, Terms, and Support, #257 Drive in light, and two sets of tests, #22 and #29. Every other old PR was checked and closed. The table in #91 says why.

Everything below is the December 24 report, kept for reading.

---

Updated December 24, 2026, 2:15 PM Pacific. To resume, say **"Continue from the Launch progress report."**

**Release 1.0 (#109) is merged.** The hosted database is being brought to 0049 by the CTO.

**Next: [#145, Release 1.1](https://github.com/Rapidual/rapidual-v2-light_1/pull/145).** One merge brings in #110 to #143. Say "merge", and use a merge commit, not squash. Everything that isn't ready is switched off. Deploy steps are in `docs/release-1.1.md` on that branch.

- On-demand is now 8 AM to 8 PM in all 21 pilot ZIPs.
- #144 (routing engine) has to renumber its migration from 0050 to 0071 after 1.1 is in.

## What's inside 1.1

These are kept for reading. **Don't merge them one by one.** #109 is already in.

| # | PR | Head | What it does |
|---|---|---|---|
| 1 | **#109** Release 1.0 → main | 9df5aaf | Every ready PR in one, with migrations 0001 to 0049 |
| 2 | **#110** One app | 59bc6c6 | Customer, Drive, WashHQ, and Admin in one app |
| 3 | **#111** Driver home and tabs | 3cb4432 | Your 8-point and 4-point reviews |
| 4 | **#112** A way forward everywhere | 6e255b2 | Closed days, broken states, no sample data |
| 5 | **#113** Say each thing once | a95c0d3 | Clarity and the Orders screen |
| 6 | **#114** Become a driver | 0d0512f | Apply in the app, review in Admin. Migration 0050. |
| 7 | **#115** App Store | 676fb9e | Privacy manifest, permission text, support links, review accounts |
| 8 | **#116** Driver checks | 694cc87 | Checkr decides, readable photos, renewals and reminders. Migration 0051. |
| 9 | **#117** Shop local | b973d28 | Suggest a store, and Admin sees who is most wanted. Migration 0052. |
| 10 | **#118** Marketplace catalog | cc6fddb | Stores, products, approval, and search. Off. Migration 0053. |
| 11 | **#119** Launch operations | 40170bb | Several pickup days per ZIP, the go-live runbook, store listing text, and two CI fixes. Migration 0054. |
| 12 | **#120** On-demand: jobs and dispatch | aed90a0 | The engine that finds one driver. Off. Migrations 0055 to 0057. |
| 13 | **#121** On-demand: card holds | bbefba7 | Hold, then charge only what's due. Off. Migration 0058. |
| 14 | **#122** On-demand: drivers | 22f5cf0 | Offers, arriving, waiting, handing back. Off. Migration 0059. |
| 15 | **#123** On-demand: customers | dec8f18 | "Pick up now," from the price to the driver at the door. Off. |
| 16 | **#124** Admin numbers and live board | 80276af | Real numbers, the on-demand board, and its switches. Migration 0060. |
| 17 | **#125** Dark mode and design docs | ba74731 | Customer screens follow the phone. Needs a new app build. |
| 18 | **#126** Crash reports | da00ecf | A way back when a screen breaks. Reports are off until you add a key. Replaces #5. |
| 19 | **#127** Drivers with no signal | 8d31dbe | A whole stop works in a garage and sends itself later. |
| 20 | **#128** Tests that don't expire | cfe11e1 | 13 tests that would have broken on their own, and six phone flows. |
| 21 | **#129** Notification choices | 2d57203 | Pick which laundry updates reach your phone. Migration 0061. |
| 22 | **#130** Wrong bag counts | 05494b9 | The customer says how many they sent, you refund the difference. Migration 0062. |
| 23 | **#131** Driver pay | 4d7cd27 | What drivers earned, and weekly payouts through Stripe. Off. Migration 0063. |
| 24 | **#132** Largest text | a62e186 | Every word whole at the largest size, on 37 screens. |
| 25 | **#133** Shop screens | 500f16f | Store pages, products, search, and one cart. Off. |
| 26 | **#134** Store checkout | ee80b72 | A hold, each store's answer, a charge for what's coming, and refunds. Off. Migration 0064. |
| 27 | **#135** The store's side | e7a0c90 | Apply, hours, products, and orders, as a mode in the same app. Off. Migration 0065. |
| 28 | **#136** Paying stores | 3e8f423 | What each store earned, refunds, and weekly payouts. Off. Migration 0066. |
| 29 | **#137** Store deliveries | f2290a6 | A paid store order goes on a driver's route, and Assign shows who it adds the least time for. Off. Migration 0067. |
| 30 | **#138** Product photos | 98497ff | Stores add photos from the app, with the location taken out first. An admin can take a product down. Migration 0068. |
| 31 | **#139** Filters and partners page | 68ffb78 | Filter stores by kind, best sellers, a shopping phone flow, and copy for rapidual.com/partners. Migration 0069. |
| 32 | **#140** Sign-up and password reset | 9c61ee5 | Reset a forgotten password, plain errors, a first screen that starts a pickup, and Your details. No migration. |
| 33 | **#141** Placeholders and parts | 7f0d61e | Loading shapes instead of spinners, feedback you can feel, and a gallery for development builds. No migration. |
| 34 | **#142** Store ratings | c2b96e6 | Customers rate a store after delivery. Off with the marketplace. Migration 0070. |

#109 lists the older PRs it replaces, so you can close those.

## Audit: every request from December 23

Checked at 9:10 PM Pacific against the code, commits, and CI, not from memory. Items finished since then are updated here.

- **Done** means the code is in an open PR with green CI. Nothing is merged, live, or tried on a real iPhone.
- **In #109** means I confirmed that PR's commits are inside the release branch.
- **The "extra queue" message (section 7) never reached this session.** I searched the whole transcript. I'm working from the one line in your audit request. If the original had more detail, paste it again.

### 1. Launch backlog (P0 to P4)

| Item | Status | Proof |
|---|---|---|
| P0a. #54 README and runbook fixes. #40 left alone. | Done | #54, in #109. #40 is still 9534c08. |
| P0b. No secrets in public views, with a CI guard | Done | #72, in #109 |
| P0c. Append-only custody photos, service-only points | Done | #73, in #109 |
| P0d. Rollbacks reviewed, finished, tested | Done | #68, in #109 |
| P1e. Real data only | Done | #75, #112. Searching the app for the old sample data finds none. |
| P1f. Server-side promos, price shown is price charged | Done | #76 |
| P1g. The moment bags are counted and charged | Done | #77, #78, #94 |
| P1h. Track: ETA, real driver, custody timeline | Done | #79 |
| P1i. Report a problem | Done | #89, #90 |
| P2j. Driver app: online, accept, swipe, intake | Done | #80, #81, #111. Trip pay is in #131. |
| P3k. Miles and CO2 from real routes | Done, shows "coming soon" | #82, #83. **Needs the real WashHQ address.** |
| P4l. Review #31, #32, #34, #39, #43, #45, #61 | Done | Reviews on each. One bug fixed in #84. |

### 2. Founder decisions

| Item | Status | Proof |
|---|---|---|
| Support phone (714) 321-1421 | Done | #88, email in #115 |
| WashHQ placeholder, Irvine 92614 | Done | #82, #83 |
| Mon to Fri, 8 to 6. Friday comes back Monday. | Done | #85, #86, #93 |
| Text names, no logos | Done | #87 |
| Reports emailed, plus the admin list | Done, **email needs Resend** | #89, #90 |

### 3. On-demand, 24/7

| Item | Status | Proof |
|---|---|---|
| Phase 0. Design, approved | Done | #95 |
| Phase 1. Jobs, dispatch, offers, card hold | Done, off | #120, #121. **Needs a run against real Stripe test mode.** |
| Phase 2. Driver offers and active job | Done, off | #122. **Needs a check on a phone.** |
| Phase 3. "Pick up now" for customers | Done, off | #123. Shows distance, not minutes, until there's a real ETA. **Needs a check on a phone with Stripe test keys.** |
| Phase 4. Live board, metrics, rollout flag | Done, off | #124. You can try it on your own account from Admin. |
| No live driver offers | Holds | Offers have their own switch, and it's off. The database refuses them until it's turned on. |

### 4. Closed days and Resend

| Item | Status | Proof |
|---|---|---|
| Closed December 25 and January 1 | Done | #92, #93, booking bug in #112 |
| Resend setup steps | Done | "To turn it on" in #89. **Needs your account.** |

### 5. "Continue from #91"

| Item | Status | Proof |
|---|---|---|
| Per-bag ladder, $7 to $5 | Done | Unchanged in code. On-demand math redone in #95. |
| Drivers can't read payment tokens | Done | #97, #98 |
| Unique bag tags | Done | #105 |
| Drivers don't see carried orders as their own | Done | #99 |
| "Not charged" only when the server confirms | Done | #100, #101 |
| App Store fixes | Done | #102, #103, #104, #115 |
| Newport Beach, Thursday December 31 | Done | #108. **Apply through 0049 first.** |
| Promo codes once per customer | Done | #106, #107 |

### 6. W0 to W9

| Item | Status | Proof and what's left |
|---|---|---|
| W0. Release branch | Done | #109 |
| W1. One app | Done | #110, #114 |
| W2. Launch fixes | Done | #109, #115 |
| W3. Design excellence | In progress | #111 to #113, #125, #132, #140, #141. Left: moving a product photo smoothly between pages, which has to be judged on a phone. |
| W4. On-demand | Done, off | #120 to #124. Left out on purpose: live ETA minutes, and offering scheduled pickups automatically. |
| W5. Marketplace | In progress | #117, #118, #133 to #139, #142. Left: catalog sync, which needs your developer accounts, and a link for stores to refer other stores, which needs the partners page live. |
| W6. Driver payouts | Done, off | #131. Pay for scheduled routes needs your rate. **Needs a run against Stripe test mode, and a lawyer's answer on ask 6.** |
| W7. Customer completeness | Done, except referral credit | Referral credit waits on ask 30. #129, #130, #140. History, receipts, addresses, and cards were in. Cancel fees are in #121 and #123. |
| W8. Reliability | Done | #126, #127, #128. The Marketplace flow is in #139, checked up to the order button. The flows passed against a web build, not on a phone. |
| W9. Release engineering | Done, except store screenshots | #115, #119 |

### 7. The extra queue

| Item | Status | Proof and what's left |
|---|---|---|
| Launch docs in the repo | Done | This report, `docs/go-live-runbook.md` and `docs/app-store-listing.md` in #119, and docs in #114 to #121 |
| `migration-siblings` CI | Done | #119. It still flags #109 because #22 is open. That clears when you close #22 after merging. |
| App Store screenshots | Blocked | They have to come from the real app. **Needs a Mac with a simulator, or your iPhone on TestFlight.** The shot list is in `docs/app-store-listing.md`. |
| Build 6 launch-screen bug | Done in code | #24, in #109, with a CI launch test. **Needs a check on a phone.** |
| Push notifications | Done in code | #10, #28, #77, #94. **Needs a check on a phone.** |
| Card hold, then capture, with idempotency | Done, off | #121, for on-demand. Scheduled pickups still save a card and charge after the count, because a pickup can be further out than a hold lasts. |
| Several pickup days per ZIP | Done | #119. Set them in Admin, Pickup days. |
| Mixed-route optimization | Done | One driver's laundry and store stops are ordered together (#12). Choosing the driver by added minutes is in #137, for store orders. |
| `docs/metrics.md` and real-data metrics | Done | #124 |
| `docs/design-system.md` | Done | #125, with `docs/design-principles.md` |

### 8. Screenshot reviews and driver approval

| Item | Status | Proof |
|---|---|---|
| Driver offline map, one Go online button | Done | #111 |
| Human dates everywhere, with a guard test | Done | #111 |
| Safe areas and tab labels, 6.1" and 6.9" | Done | #111. Checked in a web preview at iPhone sizes. |
| Closed-day booking bug | Done | #112 |
| Empty and error states | Done | #112 |
| Clarity copy | Done | #113 |
| Calmer Activity | Done | #113 |
| Sample data out of production, with a guard test | Done | #112 |
| Assign card titles | Done | #111 |
| Pricing footer | Done | #111 |
| Largest text on every customer screen | Done | #132. Measured word by word. **Needs a check on a phone.** |
| Real background check behind a flag | Done, **needs a Checkr account** | #116 |
| ID photos, private | Done | #116 |
| Expiry blocks and 30-day reminder | Done | #116 |

## Before and after

![Pick up now](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/od-customer.png?raw=true)
![A driver's trip](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/od-driver.png?raw=true)
![Dark mode](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/dark-1.png?raw=true)
![Driver review](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/checks-admin.png?raw=true)
![Shop](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/shop-local.png?raw=true)

![Driver home](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/polish-drive.png?raw=true)
![Assign](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/polish-dispatch.png?raw=true)
![Pickup days that didn't load](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/wf-window-error.png?raw=true)
![Orders](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/so-orders.png?raw=true)

The rest are in each PR. They come from the web build at iPhone sizes. **I have no Mac, so nothing has run on a phone or in the simulator.**

## What I need from you

| | Decision | My default |
|---|---|---|
| 1 | Publish rapidual.com/privacy, /terms, and /support. **All three were 404 when I checked today.** App Review will reject the app without them. | None. Only you can. |
| 2 | Apply migrations through 0049 before December 31, or the Dec 31 Newport Beach pickup won't exist | Follow the steps in #109 |
| 3 | A Sign in with Apple key, before `delete-account` is deployed | Steps in #102 |
| 4 | How many drivers you can commit, and which hours | On-demand stays off |
| 5 | What it costs to wash one bag | Economics in #95 leave it out |
| 6 | A lawyer's answer on driver classification (Prop 22) | No real driver offers |
| 7 | Minimum bags for on-demand. At 1 bag it loses $6.20 before washing. | 2 bags |
| 8 | Pay for scheduled routes | Hourly, at least $20.88 |
| 9 | How points work. Nothing awards them today, so they're hidden. | 1 point per $1, 100 points take $1 off |
| 10 | The real WashHQ address | Miles and CO2 stay "coming soon" |
| 11 | Resend, for problem-report emails | Reports still show in Admin |
| 12 | Open a Checkr account, with a package that includes a motor vehicle report. Until then nobody can be approved. | Steps in `docs/driver-checks.md` |
| 13 | Minimum driver age and license history | 21, licensed at least 1 year |
| 14 | How long to keep a declined applicant's photos. Nothing deletes them yet. | 90 days |
| 15 | Upgrade to Expo 57 before or after launch. Expo 56 has a known memory problem, and the upgrade needs a real phone to test. | After, unless TestFlight shows trouble |
| 16 | Who pays for each background check | Rapidual, and an admin starts each one |
| 17 | A lawyer's check on how you turn someone down over a report (FCRA) | Decide on Checkr, which sends the notices |
| 18 | Marketplace terms: commission, free days, delivery fee, smallest order | 15%, the first 60 days free, $5.99, $25 |
| 19 | An accountant's answer on collecting sales tax for stores | Checkout is built, and no ZIP can order until you enter its rate. Also ask which items aren't taxed. |
| 20 | Which stores to talk to first | The eight in `docs/marketplace.md` |
| 21 | Promo codes on "Pick up now" | Off. A solo trip barely breaks even. |
| 22 | Turn on crash reports. It needs a free Sentry account, and the privacy page has to name Sentry. | Off. Steps in the runbook, section 6 |
| 23 | How long someone can dispute a bag count | No limit |
| 24 | How long a store has to confirm an order, and how far apart stores on one trip can be | 30 minutes, 5 miles |
| 25 | What a driver earns for store stops, and whether the app may pick the driver by itself | Nothing is recorded until you set a rate. You pick the driver by hand. |
| 26 | A seller agreement from a lawyer. Stores don't accept any terms in the app today. | No store goes live without one |
| 27 | Publish rapidual.com/partners. The copy is in `docs/partners-page.md`. | Wait until you've agreed the terms in ask 18 |
| 28 | **Set up sign-in email before launch.** Until you do, nobody can reset a password. Steps in the runbook, "Emails from sign-in". It uses the same Resend account as ask 11. | None. Only you can. |
| 29 | Should shoppers see store ratings | Not yet. Only the store sees them. |
| 30 | Credit for referring a friend: how much, and when it's earned | No referral program. The page stays hidden. |
| 31 | Developer accounts for syncing store catalogs (Shopify, Square, or Clover) | Stores upload a file or type products in |
