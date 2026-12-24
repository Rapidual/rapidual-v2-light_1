# Launch progress report

Updated December 23, 2026, 9 PM Pacific. To resume, say **"Continue from the Launch progress report."**

**Nothing is merged, applied to hosted Supabase, deployed, built, or submitted.** Stripe settings are untouched. CI is green on every PR through #116, except `migration-siblings`, which is advisory. CI on #117 is running.

## Merge order

Say "merge" and take them in this order. Each one builds on the one before.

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

#109 lists the older PRs it replaces, so you can close those.

## Fix-first list (December 23, 7 PM)

| Item | PR | Status |
|---|---|---|
| 1. Closed Dec 25, one-time Dec 31 for Newport Beach | #112 | Done. The server offers Dec 31, then Jan 8. The Dec 25 bug was in my screenshot data. **Hosted needs migrations 0045 and 0049 for this to be true for customers.** |
| 2. Broken states | #112 | Done for booking, card, Track, orders, receipts, stops, and stores |
| 3. Driver mode | #111 | Done. The map needs a look on a real phone. |
| 4. Clarity | #113 | Done |
| 5. Declutter Activity | #113 | Done |
| 6. Layout and tab labels | #111 | Done, checked at 6.1" and 6.9". At the largest text size some customer screens still break. |
| 7. No sample data in production | #112 | Done, with a check that keeps it out |

## Driver approval (December 23, 8:15 PM)

| Item | PR | Status |
|---|---|---|
| 1. No hand-made background check | #116 | Done. Approval needs a clear Checkr result, enforced in the database. **Not tested against Checkr itself. That needs your account.** |
| 2. Show the photos | #116 | Done. Private, admins only, links last 60 seconds. The blank boxes were my test image. |
| 3. Expired documents and reminders | #116 | Done. Drivers can also send a new one, and can't go online once one has ended. |
| 4. Marketplace next | #117 | Started. Build order in `docs/marketplace.md`. |

## Before and after

![Driver review](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/checks-admin.png?raw=true)
![Shop](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/shop-local.png?raw=true)

![Driver home](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/polish-drive.png?raw=true)
![Assign](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/polish-dispatch.png?raw=true)
![Pickup days that didn't load](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/wf-window-error.png?raw=true)
![Orders](https://github.com/Rapidual/rapidual-v2-light_1/blob/claude/pr-screenshots/so-orders.png?raw=true)

The rest are in each PR. They come from the web build at iPhone sizes. **I have no Mac, so nothing has run on a phone or in the simulator.**

## Workstreams

| | Status | What's left |
|---|---|---|
| W0. Release branch | Done, #109 | Your "merge" |
| W1. One app | Done, #110, #114, and #116 | Your Checkr account |
| W2. Fix before launch | Done, #109 and #115 | A check in Xcode, and your three web pages |
| W3. Design | Started in #111 to #113. Dark customer screens are half done on `claude/route-design`, which has no PR and does not build yet. | The full design system, dark customer mode, motion, onboarding, the largest text size |
| W4. On-demand | Design approved, #95 | Phases 1 to 4, behind a flag |
| W5. Marketplace | #117 and #118 | Shopping screens, checkout, partner portal, catalog sync |
| W6. Driver payouts | Not started | Until then, "Today's earnings" counts tips only, because pay per stop isn't recorded anywhere |
| W7. Customer completeness | Not started | |
| W8. Reliability | Not started | |
| W9. Release engineering | Started in #115 | Runbook, store listing, screenshots, Expo 57 |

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
| 18 | Marketplace terms: commission, delivery fee, smallest order | 15%, $5.99, $25 |
| 19 | An accountant's answer on collecting sales tax for stores | No checkout until answered |
| 20 | Which stores to talk to first | The eight in `docs/marketplace.md` |
