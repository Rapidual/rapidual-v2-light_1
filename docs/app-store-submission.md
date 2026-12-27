# Submitting Rapidual to the App Store

What Thomas does, in order. The app side is done and tested on a computer. **It hasn't run on an iPhone yet,** so step 1 comes first.

| | Who | Time |
|---|---|---|
| 1. Prove it on a phone | You | 1 hour, then a few days of real use |
| 2. Things that must be true first | You | Depends on the WashHQ address |
| 3. App Store Connect: the app's page | You | 30 minutes |
| 4. App Privacy | You | 10 minutes |
| 5. Review accounts | You | 20 minutes |
| 6. Move to real money | You, with me | 30 minutes, on a quiet evening |
| 7. Build, screenshots, submit | You | 1 hour |

App: Rapidual, `com.rapidual.consumer`, Apple ID 6845322679, team T498D72B32, version 1.2.0. iPhone only.

## 1. Prove it on a phone

Do section 5 of [release-1.2.md](release-1.2.md) on a TestFlight build. Apple rejects apps that crash, and says to test on a device first.

## 2. Things that must be true first

- [ ] **rapidual.com/privacy, /terms, and /support all open.** The privacy page names Supabase, Stripe, Mapbox, and Expo (push), and says what a driver's location is used for.
- [ ] **The real WashHQ address is set.** Until then, Home and Your impact say "coming soon." Apple's rules ask for placeholder text to be gone before you submit. That's fine in TestFlight, and a risk in review. This is the one thing in the app I'd fix before submitting.
- [ ] **Resend is connected,** so a forgotten password gets its code. [go-live-runbook.md](go-live-runbook.md), "Emails from sign-in."
- [ ] **The Apple key is set** (`APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`). Deleting an account works without it. With it, we also cancel their Sign in with Apple.
- [ ] **Agreements.** App Store Connect, Business: the Apple Developer agreement is accepted. The app is free, so it needs no bank or tax forms.

## 3. The app's page

App Store Connect, Apps, Rapidual.

**Fill in the text.** Don't retype it. From `apps/consumer`, with the reviewer's details in your own terminal (names are at the top of `store.config.js`):

```bash
eas metadata:push --profile production
```

That fills in the name, subtitle, description, keywords, links, categories, copyright, phased release, and review notes. It doesn't submit anything.

**Then set these by hand:**

| Where | Set |
|---|---|
| Pricing and Availability | Free. Available in the **United States only**. That also means the EU's trader form doesn't apply |
| App Information, Age Rating | Answer the questions. **No** or **None** to every one. It sells laundry pickup, with no chat between people, no web browser, and no public posts |
| App Information, Content Rights | Yes, it shows third-party content: retailers' names, the logos and product photos an admin loaded, and links. Apple can ask for proof that you may use them. Have each retailer's yes in writing before you submit, or turn logos off first (docs/same-day-stores.md) |
| App Information, Sign-In | Uses Sign in with Apple |
| Encryption | Already answered in the build: only standard encryption |
| Digital Services Act | Not a trader in the EU. The app isn't sold there |
| Version Release | "Manually release," with a phased release over 7 days |

## 4. App Privacy

App Store Connect, App Privacy, Get Started. **Yes, we collect data.** Tick exactly these. For each one but Search History: used for **App Functionality** only. All of them: **linked** to the person, and **not** used for tracking.

| Apple's name | What it is here |
|---|---|
| Name | The account, and a driver's legal name |
| Email Address | Sign-in and receipts |
| Phone Number | So a driver or support can call |
| Physical Address | Where to pick up |
| Payment Info | Stripe holds the card. We keep the brand and last four digits |
| Precise Location | The pin on a pickup address, and an online driver's position. **Customers' phones are never asked for location** |
| Photos or Videos | Bags, a problem report, proof of delivery, a driver's documents, products for sale |
| Customer Support | Problem reports |
| Other User Content | Wash preferences, delivery notes, ratings |
| User ID | The account's ID |
| Device ID | The code that lets us send that phone a notification |
| Purchase History | Orders and receipts |
| Search History | Words typed in Shop. **Tick Analytics for this one, not App Functionality.** Kept 60 days. A store sees a word once three people have looked for it, and never who |
| Other Data Types | A driver's car, plate, and license and insurance dates |

If the build has crash reporting on (`EXPO_PUBLIC_SENTRY_DSN`), add **Crash Data**: App Functionality, **not** linked, not tracking.

Leave everything else off: no contacts, health, browsing history, audio, advertising data, or usage data. The list comes from `privacyManifest` in `app.config.ts`, which ships inside the app. A test fails if this table and that file ever disagree.

## 5. Review accounts

Apple signs in and uses it. Follow [app-store-review.md](app-store-review.md) to make both accounts in the app:

- **Customer:** an address in 92660, and one booked pickup, so Track and Bag tags aren't empty.
- **Driver:** `is_driver` on, with that pickup assigned.
- **Put a real card of yours on the customer account.** The App Store build takes real cards, and a reviewer won't use theirs. Booking doesn't charge it. Cancel the pickup when review ends.

App Store Connect, App Review Information: sign-in required, the customer's email and password, your name, phone, and email. Attach the driver's sign-in as a text file, and a **1-minute screen recording** of a driver going online and opening Apple Maps. Apple often asks why an app uses location in the background, and the recording answers it.

## 6. Move to real money

The server holds one Stripe key. Changing it ends test mode for everyone, TestFlight included. So do this last, on an evening with nothing in progress.

Before that cutover, run the read-only preflight. It checks that TestFlight is still on test keys, that the secret key and publishable key are the same mode, that the required webhook events are listed, and that the required settings are present. It prints no secret and does not call Stripe:

```bash
node --experimental-strip-types scripts/stripe-preflight.mjs --fixture fixtures/stripe-preflight/testflight.json
```

A live cutover uses the same checker with `"mode": "live-cutover"`. The TestFlight publishable key in that check must still start with `pk_test_`.

To check the real settings without printing them, put the webhook event names in a file, one per line, and run the checker in your own terminal:

```bash
node --experimental-strip-types scripts/stripe-preflight.mjs --mode testflight --events /path/to/webhook-events.txt
```

For the live cutover, use `--mode live-cutover` and set `TESTFLIGHT_STRIPE_PUBLISHABLE_KEY` to the TestFlight key, which must still start with `pk_test_`.

1. In Stripe, turn off test mode. Finish activating the account for Rapidual, Inc.
2. In Admin, finish or cancel every test pickup. A card saved in test mode can't be charged for real. This must return 0:
   ```sql
   select count(*) from orders where stage <> 'delivered' and not paid and stripe_payment_method_id is not null;
   ```
3. Add the live webhook: same address and events as [go-live-runbook.md](go-live-runbook.md), section 4.
4. `supabase secrets set` these three, all live: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_ACCOUNT_ID`.
5. **Forget the test customers,** once, right after step 4. Stripe's live side has never heard of them, and until this runs, everyone who tested the app can't save a card:
   ```sql
   update profiles set stripe_customer_id = null where stripe_customer_id is not null;
   ```
   Never run it after the first real card is saved.
6. In Expo, the `production` environment gets the live publishable key, `pk_live_`. `preview` keeps the test one, and that build can't pay anymore.
7. Book one bag with your own card. Count it. $7.00 leaves your card. Refund it in Stripe.

## 7. Build, screenshots, submit

```bash
cd apps/consumer
eas env:list --environment production      # five names, and the Stripe key starts with pk_live_
eas build --platform ios --profile production
eas submit --platform ios --profile production --latest
```

Apple needs builds made with Xcode 26 or later. Expo's default for this version of the app is new enough. If Apple says otherwise, the build log's first page names the Xcode it used.

**Screenshots.** Take them on a real iPhone Pro Max, from this build, on the review customer's account: 1320 by 2868. You need at least one, and up to ten. The six to take, with captions, are in [app-store-listing.md](app-store-listing.md).

**Submit.** Version 1.2.0, pick the build, Add for Review, Submit. Leave the server on, and the booked pickup in place, until Apple answers.

**When it's approved,** press Release yourself, on a weekday morning. It reaches everyone over seven days. If something's wrong, press Pause.

## What Apple checks, and where we stand

| Apple's rule | Here |
|---|---|
| No crashes, no dead ends (2.1) | Opens with broken saved data, an expired sign-in, no internet, and a server that's down. Tested on a computer, **not on a phone** |
| No placeholders (2.1) | Stores we can't open are gone. **"Coming soon" for miles and CO₂ stays until the WashHQ address is set** |
| Background use has a reason (2.5.4) | Location only, only for a driver, and only after they tap Go online. The reason is on the screen above the button. It ends at Go offline |
| Physical services don't use Apple's in-app purchase (3.1.3(e)) | Stripe |
| Sign in with Apple beside other sign-ins (4.8) | Yes |
| Delete your account in the app (5.1.1(v)) | Account, at the bottom. No call or email needed. What it deletes and keeps is in [app-store-review.md](app-store-review.md) |
| Ask only for what's needed, when it's needed (5.1.1) | Notifications after someone books. Camera and photos on tap. Calendar on tap. Location never for customers |
| The privacy answers match the app (5.1.1) | One list, checked by a test |
| Largest text and VoiceOver | Every screen checked at the largest text for cut-off words |

## If Apple says no

Send me their message word for word. The usual ones, and the answers:

- **"We couldn't sign in" or "couldn't book."** The account's address must be in 92660, with a card saved.
- **"Why background location?"** Point to the recording, and to the driver steps in the notes.
- **"Placeholder content."** The WashHQ address, step 2.
