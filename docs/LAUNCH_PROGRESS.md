# Launch progress report

Updated December 23, 2026. To resume, say **"Continue from the Launch progress report."**

Every backlog item has an open PR or a posted review. **Nothing is merged, applied to hosted Supabase, deployed, or built.** Stripe settings are untouched. CI is green on every PR I opened, except one advisory check on #71. #54 stays red on `pgtap` until it ships through #71.

## Backlog

| Item | PR | Head | Status | What's left |
|---|---|---|---|---|
| a. Runbook fixes | #54, with #40 unchanged at 9534c08 | bc7937e | Done | Ships through #71 |
| b. Views never expose secrets | #72 | 5f3bd4a | Done | Merge after #62 |
| c. Custody photos and loyalty | #73 | 1c36d1e | Done | Merge after #72 |
| d. Rollbacks | #68 | 70ed790 | Done | Ships through #71 |
| e. Real data only | #75 | 840d375 | Done | Merge |
| e. Pickup hours, no Saturdays | #85 server, #86 app | ac658a0, 42189db | Done | Apply #85 before the app ships |
| e. Closed dates | #92 server, #93 app, #94 push | de13a7d, 63ec87a, 332d5ef | Done | Apply #92 before the app ships |
| e. Support phone | #88 | 763e721 | Done | Merge |
| f. Promos on the server | #76 | 0426564 | Done | Deploy `quote-laundry` before the app build |
| g. "WashHQ counted N bags" | #78 app, #77 push | 8c12c75, c3f5db8 | Done | See the push on a real phone |
| h. Track | #79 | ac862a2 | Done | Check the map on a real phone |
| i. Problem reports | #89 server, #90 apps | 571dacb, 8e5df14 | Done | You're setting up Resend. Until then reports save, show in the admin list, and log a warning. |
| j. Driver app | #81 app, #80 server | aaa441e, adea571 | Built | Phone test: camera, haptics, background location, map |
| k. Miles and CO2 | #82 server, #83 app | 2ebb2e3, 7ea6a43 | Built, shows "coming soon" | Real WashHQ address |
| l. Payments review | Reviews on #31, #32, #34, #39, #43, #45, #61 | | Posted | Follow-ups below |

Also open: **#71** (6d96721), the branch that lets the database PRs merge. **#74** (d4fd2f9), tests that broke when a hardcoded date passed. **#84** (0c214e2), a tip bug found during the payments review.

**On-demand epic: #95** (bc49e5f), the Phase 0 design. Waiting for approval. Phase 1 hasn't started.

`REDESIGN_SPEC.md` isn't on any branch, so I worked from the backlog text.

## Your decisions

| Decision | Where | Result |
|---|---|---|
| 1. WashHQ placeholder | #82 | One row, `depots.washhq`, marked temporary. Driver routes and ETAs use it. Miles and CO2 can't. |
| 2. Mon–Fri, 8 AM–6 PM | #85, #86 | The server refuses anything else. Windows are 8–11, 11–2, and 2–6. |
| 3. No Saturdays | #85, #86 | Friday comes back Monday. Checkout says so three times: picking the day, confirming, and booked. |
| 4. No logos | #87 (a5a17d2) | Text wordmarks. The logo files are out of the app. Permission is listed as "not granted" for every store. |
| 5. Support phone | #88 | Tap to call in five places across both apps. One config line. |
| 6. Problem reports | #89, #90 | Emailed right away, retried if it fails. Admins get a Reports tab. |
| 7. Closed December 25 and January 1 | #92, #93, #94 | One list you can edit with one line of SQL. Not offered, and refused by the server. |

## Merge order

The database PRs can't merge one by one, because the number-gap check refuses the older numbers. #71 holds migrations 0006 to 0037 together.

1. **#71**, then #77, #94 and #84. The last commits on #54 and #68 only fix test dates, and both merge cleanly.
2. **#62**, renamed from `0040` to `0038`. Then **#72, #73, #80, #82, #85, #89, #92** in that order. My numbers each move down by two. Expect small conflicts with #71 in `ci.yml` and the functions README.
3. **The app:** #75, #76, #78, #79, #81, #83, #86, #87, #88, #90, #93 in that order, on top of build 14. Expect small conflicts with #71 in `charges.ts` and `supabase/config.toml`.
4. **#34** and **#61** any time. #34 conflicts with #71 in the functions README only.

I merged #71 with the whole second step on a local copy. Every migration applies and the full SQL suite passes.

**Going live:**
1. Apply the database in number order.
2. Deploy the functions named in the PRs.
3. Ship the driver app with or before the customer app. Both need the new database.

One cost: until customers update, build 14 can't add or redeem points, because #73 blocks phones from writing them. Points never change what the server charges, so nobody pays the wrong amount. This replaces my earlier advice to ship #75 before #73.

#3, #4, #6, #8, #9, #10 and #11 have nothing that isn't already in #71 and can close. #82 replaces #13 and #19. #81 includes #18 and #63.

## Still needed from you

1. **The real WashHQ address.** Miles and CO2 turn on with it.
2. **Written logo permission** from each retailer.
3. **"Merge" for #71.** Everything in the database waits on it.
4. **Newport Beach before January 8.** It picks up on Fridays only, and both closed days are Fridays. Do you want a one-time pickup on another day?
5. **Your answers on #95.** Say "defaults", or change any of them.

Can wait: whether a promo code works once per customer (today it can be reused), how points are earned, whether repeat pickups should book themselves, whether a driver can decline a stop, and which of two issues keeps the number B-298.

## Payments review

I found nothing in the seven PRs that charges a customer twice or charges the wrong amount.

- **#84** fixes older tip code: going from a $5 tip to $8 and back to $5 could show "card declined" for about a day.
- **#39 and #43** can say "You have not been charged" when the app doesn't know that. Neither is in the customer app today. Fix the wording before in-app store checkout returns.
- Smaller suggestions are on #32, #34 and #61. #31 and #45 need no changes.

## Known risks, not fixed

- **Each ZIP has one pickup day a week.** Monday to Friday is spread across neighborhoods, so an Irvine customer sees Tuesdays only.
- **Bag tags use only the first 8 characters of the order id.** Two orders could share a tag. Unlikely at launch volume.
- **A customer's driver can read two payment reference fields** on the order: `laundry_charge_token` and `stripe_payment_method_id`.
- **A driver using the customer app may see orders they carried** in their own activity.

## How it was tested

Unit, database, and function tests, plus live runs of both apps in a browser against a local database. Mapbox, Resend, and the Stripe outage tests used stand-ins. **Nothing was tested on a phone, with real Stripe or Resend, or on the hosted project.** The driver app's Maestro flow hasn't been run.
