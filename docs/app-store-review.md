# App Review: the checklist

What Apple looks at, what we give them, and what to check before you press Submit. The steps for the whole submission are in [app-store-submission.md](app-store-submission.md). Nothing here submits anything.

## 1. The privacy manifest

`PrivacyInfo.xcprivacy` isn't a file in this repository. Expo writes it into the app at build time from `privacyManifest` in `apps/consumer/app.config.ts`. Change it there.

| Part | What ours says |
|---|---|
| Tracking | None, and no tracking domains. There's no ad or tracking library, so the app never asks to track |
| Reasons for using certain phone features | User defaults, file dates, disk space, and time since start, with every reason our libraries give |
| What we collect | 15 kinds, all tied to the account, none for tracking. The same list is in App Store Connect, App Privacy |
| Crash data | Only in a build made with `EXPO_PUBLIC_SENTRY_DSN` |

**The finished app is checked, too.** `node scripts/check-ios-app.mjs Rapidual.app` reads a built app the way Apple does. The iPhone run on GitHub does it every time, under "What Apple would find in it."

`apps/consumer/__tests__/privacy-manifest.test.ts` reads every library's own manifest and fails if ours leaves out a reason. It also fails if the table in the submission guide and the manifest disagree.

**Two things that are off would change the answers.** Look at these before turning either on in an App Store build:

- [ ] `health_stipend`: a driver sends proof of a health plan. Decide with counsel whether that's Apple's **Health** kind.
- [ ] `driver_incidents`: an accident report says if someone was hurt. Same question.

If the answer is yes, add it in `app.config.ts` and App Store Connect together, and make a new build.

**After a build,** check the real file once:

```bash
unzip -o Rapidual.ipa -d /tmp/ipa && plutil -p /tmp/ipa/Payload/*.app/PrivacyInfo.xcprivacy
```

## 2. The reviewer's accounts

Apple's reviewers sign in and use the app. They need a customer account and a driver account, because the driver side is why the app asks for location in the background.

### Rehearse on your computer

`scripts/seed-app-review.mjs` makes both accounts on local Supabase. It refuses any other server.

```sh
supabase start
SUPABASE_SERVICE_ROLE_KEY=<local key from "supabase status"> \
REVIEW_PASSWORD=<12 characters or more> node scripts/seed-app-review.mjs
```

### Set up the real review (founder)

No script touches the hosted project. Make the accounts the way a customer would:

1. In the App Store build, sign up as the review customer. Use an email you can read. Add an address in 92660.
2. Sign up as the review driver with a second email. In Supabase, open `profiles` and set `is_driver` to true for that account.
3. If `document_gate` is on, type the review driver's license and insurance dates in Admin, Driver records. Without them, the driver can't take a stop, and the reviewer sees a wall.
4. As the customer, book a pickup for the first open day. The App Store build takes real cards, so use one of yours. Saving it doesn't charge it. Rapidual charges after WashHQ counts the bags, so cancel the pickup when the review ends.
5. In Admin, open Assign and give that pickup to the review driver.
6. In App Store Connect, under App Review Information, enter the customer's sign-in and attach the driver's. Never put the passwords in this repository.

**The reviewer will try deleting an account.** The review customer has a pickup booked, so the app says no until it's done, which is right but looks like a failure. The notes to Apple tell them to sign up with a new email for that.

### Notes for Apple

They're in `apps/consumer/store.config.js`, and `eas metadata:push` sends them. Same-Day Stores and Pick up now are left out until you say they're on ([app-store-submission.md](app-store-submission.md), section 3). App Store Connect has room for one sign-in, so use the customer's there and attach the driver's in a text file under App Review Information.

## 3. Why the app uses location in the background

Paste this if Apple asks. Each line is true of the code today.

> Rapidual picks up and returns laundry. Only a driver's phone is asked for location, and only after the driver taps Go online. The driver opens Apple Maps to drive to the next stop, so Rapidual is in the background while the customer watches the driver come. That's the only reason for background location. The blue bar shows the whole time. It stops when the driver taps Go offline. Customers' phones are never asked for location.

| Apple can check | Where it is |
|---|---|
| Asked for "While Using," never "Always" | `NSLocationWhenInUseUsageDescription` in `app.config.ts` |
| The reason is on the screen before the question | Drive, above Go online |
| It ends | Go offline, signing out, and deleting the account |
| The only background mode is location | `UIBackgroundModes: ["location"]`. A library adds a second one, and `plugins/withOnlyWhatWeUse.js` takes it back out |

Attach the one-minute recording from the submission guide, section 5.

## 4. Deleting an account

Account, at the bottom, **Delete account**. No call or email. Apple's rule is 5.1.1(v).

**It waits** while a laundry or store order is open, a "Pick up now" is in progress, a bank is holding money, a delivered order isn't paid, or a driver is on the way to a stop or has someone's bags. The screen says which.

**It ends** weekly pickups, so nothing is booked or charged again, and signs out every phone.

| It deletes | It keeps, with no name on it | It keeps as it was |
|---|---|---|
| Name, phone, email, addresses, gate codes, notes, photos of bags and doors, chat, reports, ratings' words, saved cards, credits, notifications, driver documents and health proof | Orders, amounts, tax, tips, ZIP, dates, Stripe's payment ids, which partner's code was used | A driver's pay, hours, miles and top-ups. Accident reports, which have the driver's name. The words someone agreed to for weekly pickups, and when it ended |

The last column is tied to an account number that no longer leads to anyone, except accident reports. Counsel should confirm how long each is kept, and the privacy page should say so.

`supabase/tests/0131_launch_kit.sql` plants one made-up person's name, phone, door, and notes in 20-odd places, deletes the account, and looks through every column in the database for them. It fails if it finds one.

## 5. Before you submit

**Run these.** Each has to say yes.

- [ ] `pnpm pilot-preflight` says READY, with hosted and Stripe checked, not skipped
- [ ] `pnpm typecheck`, `pnpm lint`, and `pnpm test` pass on the commit you build
- [ ] `delete-account` and `quote-laundry` are deployed from that same commit

**Look at these on a real iPhone,** in the App Store build:

- [ ] Sign up with a new email, then delete that account. Try to sign in again: it says no
- [ ] The same with Sign in with Apple. Settings, your name, Sign in with Apple: Rapidual is gone
- [ ] The review customer signs in, and Track shows the booked pickup
- [ ] The review driver goes online, opens Apple Maps, and goes offline. The blue bar comes and goes
- [ ] Say no to notifications, camera, and location. Nothing gets stuck
- [ ] Largest text, and VoiceOver through one booking
- [ ] No internet: the app says so, and works when it's back

**Read these once more:**

- [ ] If no store is open, there's no Shop tab. If one is, it has products and open hours
- [ ] No "coming soon" anywhere. Miles and CO₂ say it until WashHQ's real address is set
- [ ] Every retailer whose name or logo shows has said yes in writing
- [ ] **rapidual.com/privacy, /terms, and /support have no yellow TODO on them.** The mailing address goes in `MAILING_ADDRESS` in `apps/web/src/lib/company.ts`, and then the website is published again. Apple turns an app down for a placeholder
- [ ] Counsel has read all three, and how long records are kept
- [ ] Every switch that's on is meant to be on. A reviewer sees what a customer sees
- [ ] If Apple Pay is on, the button works with a real card, and card entry works with it off ([go-live-runbook.md](go-live-runbook.md), section 7)
