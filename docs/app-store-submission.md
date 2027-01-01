# Submitting Rapidual to the App Store

Everything you need, in order, with the answers written out. Nothing in this repository submits anything. You press every button.

| | Who | Time |
|---|---|---|
| 1. Prove it on a phone | You | 1 hour, then a few days of real use |
| 2. Things that must be true first | You | Depends on the WashHQ address |
| 3. The app's page, age rating, and encryption | You | 30 minutes |
| 4. App Privacy | You | 10 minutes |
| 5. Review accounts and notes | You | 20 minutes |
| 6. Move to real money | You, with me | 30 minutes, on a quiet evening |
| 7. Build, screenshots, submit | You | 1 hour |

App: Rapidual, `com.rapidual.consumer`, Apple ID 6845322679, team T498D72B32, version 1.2.0. iPhone only. An iPad runs it in a phone-size window, and Apple often reviews it on one.

## 1. Prove it on a phone

Apple rejects apps that crash, and says to test on a device first. Computers and the iPhone simulator have done what they can. These need a real phone, on a TestFlight build, still on Stripe's test mode. Test card: 4242 4242 4242 4242, any future date, any code.

| Try this | It's right when |
|---|---|
| Install fresh. Open it in airplane mode | It says there's no connection. It doesn't sit on the logo or a white screen |
| Without signing in, tap **See prices and where we pick up**. Type 95014 | "Not in 95014 yet," and the cities we do serve |
| Sign up with Apple. Hide your email | You're in, and it asks your name once |
| Say no to notifications, then to the camera | Nothing gets stuck, and the rest still works |
| Book a pickup. Open the card sheet and swipe it down | Nothing was booked and nothing was charged. Tap Book again and it works |
| Turn off Wi-Fi in the middle of confirming | It says what happened. Orders shows one pickup, never two |
| Force-quit the app. Tap a notification about your order | It opens that order |
| Sign out. Tap a rapidual.com/r/ link in Messages, then sign in | The code is kept and applied |
| As the driver: Go online, open Apple Maps for 5 minutes, come back, Go offline | The blue bar comes, the customer sees the driver move, the blue bar goes |
| Settings, Accessibility, Larger Text, all the way up. Then dark mode | Nothing cut off on Home, booking, Orders, and a driver's stop |
| Delete the account you made with Apple | You're signed out. Settings, your name, Sign in with Apple: Rapidual is gone |
| On an iPad, tap our phone number | It shows the number to call from a phone |

The longer driver and WashHQ checklist is section 5 of [release-1.2.md](release-1.2.md).

## 2. Things that must be true first

- [ ] **rapidual.com/privacy, /terms, and /support all open,** in a private browser window, on a phone. From the computer that wrote this on December 27, /privacy and /support returned an error. Apple opens all of them, and the app links to them. The new privacy page is in this release, so the website has to be deployed before you submit.
- [ ] **rapidual.com/.well-known/apple-app-site-association opens** and shows `T498D72B32.com.rapidual.consumer`. Without it, our links open the website instead of the app.
- [ ] **The real WashHQ address is set.** Until then, Home and Your impact say "coming soon." Apple's rules ask for placeholder text to be gone before you submit. That's fine in TestFlight, and a risk in review. This is the one thing in the app to fix before submitting.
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

**The listing promises laundry only, until you say more is on.** Add these in front of the command when the service is really switched on in Admin, and leave them out when it isn't. Apple rejects a listing for something the reviewer can't find.

| Add | It adds |
|---|---|
| `APP_LISTING_PICKUP_NOW=on` | Pick up now, 8 AM to 8 PM, in the description and in the notes to Apple |
| `APP_LISTING_STORES=on` | Same-Day Stores, in the description and in the notes to Apple |

**Then set these by hand:**

| Where | Set |
|---|---|
| Pricing and Availability | Free. Available in the **United States only**. That also means the EU's trader form doesn't apply |
| App Information, Age Rating | The table below. It comes out **4+** |
| App Information, Content Rights | Yes, it shows third-party content: retailers' names, the logos and product photos an admin loaded, and links. Apple can ask for proof that you may use them. Have each retailer's yes in writing before you submit, or turn logos off first (docs/same-day-stores.md) |
| App Information, Sign-In | Uses Sign in with Apple |
| Encryption | Already answered in the build. See below |
| Digital Services Act | Not a trader in the EU. The app isn't sold there |
| Version Release | "Manually release," with a phased release over 7 days |

### Age rating, question by question

Apple's form asks about each of these. Every answer is **No** or **None**, but one.

| Apple asks | Answer | Why |
|---|---|---|
| Parental controls, age assurance | No | There's nothing to keep from a child |
| Unrestricted web access | No | The app has no browser. Links open Safari |
| User-generated content | No | No customer sees another's words or photos. Ratings and reports go to us and to the store or driver they're about |
| Social media | No | |
| Messaging and chat | No | Customers write to our support, not to each other |
| **Shared location** | **Yes** | A driver on the way shows on the customer's map. It doesn't raise the rating |
| Advertising | No | Nobody pays to be shown |
| Profanity, horror, alcohol, tobacco, drugs | None | Same-Day Stores can't carry alcohol, tobacco, or cannabis. The list is in the database, and a product on it can't be added |
| Dating and relationships | None | |
| Medical information, wellness | None | We don't deliver prescriptions or give advice |
| Sexual content, violence, weapons | None | |
| Gambling, simulated gambling, contests, loot boxes | None | Credits and promo codes aren't a contest |

The database refuses those products (migration 0121). If a store ever sells alcohol here, the rating is no longer 4+.

### Encryption (export compliance)

The build carries `ITSAppUsesNonExemptEncryption = NO`, so App Store Connect shouldn't ask. If it does:

| It asks | Answer |
|---|---|
| What type of encryption algorithms does your app implement? | **None of the algorithms mentioned above** |
| Why that's true | The app only uses what's built into iOS: HTTPS to talk to our servers, and the Keychain to keep you signed in. It has no encryption of its own, and no VPN or encrypted chat |
| Documents to upload | None |

## 4. App Privacy

App Store Connect, App Privacy, Get Started. **Yes, we collect data.** Tick exactly these. For each one but the last two in the table: used for **App Functionality** only. All of them: **linked** to the person, and **not** used for tracking.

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
| Other Data Types | A driver's car, plate, and license and insurance dates |
| Search History | Words typed in Shop. **Analytics, not App Functionality.** Kept 60 days. A store sees a word once three people have looked for it, and never who |
| Product Interaction | How Stripe's card sheet was used, which Stripe ties to the payment. We don't see it. **Analytics and App Functionality,** as Stripe says |

If the build has crash reporting on (`EXPO_PUBLIC_SENTRY_DSN`), add **Crash Data**: App Functionality, **not** linked, not tracking.

**Leave everything else off:** no contacts, health, browsing history, audio, advertising data, or other usage data. The list comes from `privacyManifest` in `app.config.ts`, which ships inside the app. A test fails if this table and that file ever disagree.

**Who gets what.** Apple counts what the libraries inside the app collect, too. This is every company the app talks to.

| Company | Why it's there | What it gets | Covered by |
|---|---|---|---|
| Supabase | Our server and database | Everything in the table above but the card number | All of it |
| Stripe | Cards, Apple Pay | Card number, billing ZIP, signs of fraud on the payment, and how its card sheet was used | Payment Info, Name, Product Interaction |
| Mapbox | Maps, address search, drive times | The words of an address being typed, the map being looked at, and a driver's stops. **Its own usage reports are turned off** before a map opens. Its files still list what they'd hold, so a tool that reads them may name location and usage | Physical Address, Precise Location |
| Expo and Apple | Notifications | The code for that phone, and the words of the notification | Device ID |
| Expo | App updates | That a copy of the app asked if there's a newer one. No name or account | Nothing to tick |
| Apple, Google | Signing in, if they choose it | Nothing from us. They give us a name and email | Name, Email Address |
| Apple Maps, Google Maps, Waze | A driver taps Directions | The address of the stop, handed to that app | Not collected by us |
| Sentry | Crash reports, only if you turn it on | What broke, with names, emails, and addresses taken out | Crash Data |

There's no advertising, tracking, or analytics library in the app, so it never asks "Allow Rapidual to track?"

**If you turn Sentry on,** add one line to rapidual.com/privacy first: "Sentry — crash reports, with no name or contact details."

## 5. Review accounts

Apple signs in and uses it. Follow [app-store-review.md](app-store-review.md) to make both accounts in the app:

- **Customer:** an address in 92660, and one booked pickup, so Track and Bag tags aren't empty.
- **Driver:** `is_driver` on, with that pickup assigned.
- **Put a real card of yours on the customer account.** The App Store build takes real cards, and a reviewer won't use theirs. Booking doesn't charge it. Cancel the pickup when review ends.

App Store Connect, App Review Information: sign-in required, the customer's email and password, your name, phone, and email. Attach the driver's sign-in as a text file, and a **1-minute screen recording** of a driver going online and opening Apple Maps. Apple often asks why an app uses location in the background, and the recording answers it.

**The notes to Apple** are in `apps/consumer/store.config.js`, and step 3's command sends them. This prints them, to read first or paste by hand:

```bash
cd apps/consumer && node -p 'require("./store.config.js").apple.review.notes'
```

They say what Rapidual is, how to use it from outside Orange County, what to tap as a customer and as a driver, why payments are Stripe's and not Apple's, and how to delete an account. No sign-in is in them, and a test fails if one ever is.

**While Apple is reviewing, a person has to be on the other end.** A reviewer may ask for a real pickup or place a store order. Watch Admin, and cancel theirs with no charge.

## 6. Move to real money

**TestFlight stays on test cards. Only the App Store build takes real ones.** A TestFlight or preview build with a live key stops before it starts (`checkBuild` in `app.config.ts`).

The server holds one Stripe key. Changing it ends test mode for everyone, TestFlight included: their app keeps the test key, and can't pay anymore. So do this last, on an evening with nothing in progress.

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

**The first build has to be in a terminal you're sitting at.** It asks you to sign in to Apple, and turns on Associated Domains for the app, which our links now need. After that it can run by itself.

Apple needs builds made with Xcode 26 or later. Expo's default for this version of the app is new enough. From April 2027 it's Xcode 27: see [upgrade-ios27.md](upgrade-ios27.md). If Apple says otherwise, the build log's first page names the Xcode it used.

**Look at the file Apple will get,** once, on a Mac. Unzip the `.ipa`, then:

```bash
node scripts/check-ios-app.mjs "Payload/Rapidual.app"
```

It reads the app the way Apple does: background modes, permission wording, privacy manifests, and every phone feature that needs a reason. It says what's missing.

**Screenshots.** Take them on a real iPhone Pro Max, from this build, on the review customer's account. No transparency, `.png` or `.jpg`.

| Size | Pixels, upright | Needed |
|---|---|---|
| 6.9 inches | 1320 × 2868 (1290 × 2796 and 1260 × 2736 also work) | **This one set is enough.** Apple shrinks it for smaller phones |
| 6.5 inches | 1284 × 2778 or 1242 × 2688 | Only if there's no 6.9-inch set |
| iPad | | No. The app is iPhone only |

You need at least one, and up to ten. The ones to take, with captions, are in [app-store-listing.md](app-store-listing.md). Don't show a retailer's logo unless they've said yes in writing.

**Submit.** Version 1.2.0, pick the build, Add for Review, Submit. Leave the server on, and the booked pickup in place, until Apple answers.

**When it's approved,** press Release yourself, on a weekday morning. It reaches everyone over seven days. If something's wrong, press Pause. Then set `NEXT_PUBLIC_APP_STORE_URL` on the website to the app's App Store link and build it again, so "Get the app" goes there.

## What Apple checks, and where we stand

| Apple's rule | Here |
|---|---|
| No crashes, no dead ends (2.1) | Opens with broken saved data, an expired sign-in, no internet, and a server that's down. Tested on a computer, **not on a phone** |
| No placeholders (2.1) | Stores we can't open are gone, and with no store open, so is Shop. No beta or test wording. **"Coming soon" for miles and CO₂ stays until the WashHQ address is set** |
| Background use has a reason (2.5.4) | Location only, only for a driver, and only after they tap Go online. The reason is on the screen above the button. It ends at Go offline |
| Physical services don't use Apple's in-app purchase (3.1.3(e)) | Laundry, goods, delivery, and tips to a person. Stripe |
| Look before you sign up (5.1.1(v)) | Prices and our area, with no account |
| Works on an iPad, with no phone or Mail (2.4.1) | Every call, email, map, and web link says what to do if it can't open |
| Sign in with Apple beside other sign-ins (4.8) | Yes, above Google, with Apple's own button |
| Delete your account in the app (5.1.1(v)) | Account, at the bottom. No call or email needed. What it deletes and keeps is in [app-store-review.md](app-store-review.md) |
| Ask only for what's needed, when it's needed (5.1.1) | Notifications after someone books. Camera and photos on tap. Calendar on tap. Location never for customers |
| The privacy answers match the app (5.1.1) | One list, checked by a test |
| Largest text and VoiceOver | Every screen checked at the largest text for cut-off words |

## If Apple says no

Send me their message word for word. The usual ones, and the answers:

- **"We couldn't sign in" or "couldn't book."** The account's address must be in 92660, with a card saved.
- **"Why background location?"** Point to the recording, and to the driver steps in the notes.
- **"Placeholder content."** The WashHQ address, step 2.
