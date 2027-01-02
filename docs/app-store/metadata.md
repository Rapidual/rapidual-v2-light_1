# App Store metadata

Made by `node scripts/app-store/metadata.mjs`. Don't edit this page: change `apps/consumer/store.config.js` or [app-store-submission.md](../app-store-submission.md) and run it again. A test fails if they disagree.

`eas metadata:push` can send the words for you. This page is for reading them first, or pasting by hand. Nothing here has been sent to Apple.

**This is the full launch: laundry, Same-Day Stores, and Pick up now.** Apple rejects a listing for something the reviewer can't find. If a service is off on the day you submit, leave its part out. What changes is under each one.

## The words

**Name** (8 of 30)

```text
Rapidual
```

**Subtitle** (29 of 30)

```text
Laundry and errands, one trip
```

With stores off: `Laundry picked up in OC`

**Promotional text** (126 of 170). You can change this one any time, without a review.

```text
Book a pickup in Newport Beach, Costa Mesa, Irvine, or Huntington Beach. $7 a bag, down to $5 with more bags. No subscription.
```

**Description** (1045 of 4000). With a service off, leave out its paragraph: PICK UP NOW, or SAME-DAY STORES.

```text
Rapidual picks up your laundry, washes it, and brings it back the next weekday.

HOW IT WORKS
Pick a day. Leave your bags at the door. We scan every bag, count them at WashHQ, and bring them back clean.

CLEAR PRICES
$7 for one bag, down to $5 a bag for five or more. You see the price before you book. Your card is charged after we count your bags, never before.

ALWAYS KNOW WHERE IT IS
Every bag has its own tag. See each scan, and see your driver on the map while they're on the way.

NO SUBSCRIPTION
Book when you need it.

Pickups run Monday to Friday, 8 AM to 6 PM, in parts of Orange County, California. Friday pickups come back Monday. Your ZIP decides which days.

PICK UP NOW
Need it gone today? Ask for a driver 8 AM to 8 PM, every day but Christmas and New Year's Day. You see the whole price first.

SAME-DAY STORES
Order from stores you know. We shop for it, and a driver brings it that day. You pay the store's receipt plus delivery: $5.99, or $3.99 when it rides with your laundry.

Need a hand? Call us 8 AM to 8 PM, every day.
```

**Keywords** (90 of 100)

```text
laundry,wash,fold,pickup,delivery,laundromat,Orange County,Newport Beach,Irvine,Costa Mesa
```

**What's new**

```text
See every bag scan as it happens. Watch your driver on the map, and know when their signal drops. Book again in a tap. And if you lose your connection, nothing gets booked twice.
```

## Links

| | |
| --- | --- |
| Support | https://rapidual.com/support |
| Privacy policy | https://rapidual.com/privacy |
| Marketing | https://rapidual.com |

All three have to open in a private browser window before you submit. The website has to be deployed first.

## The rest of the page

| | |
| --- | --- |
| Category | Lifestyle, then Shopping |
| Copyright | 2027 Rapidual, Inc. |
| Price | Free |
| Where | United States only |
| Version | 1.3.0, released by hand, over seven days |

## Age rating

It comes out **4+**. People still have to be 18 to have an account, and the Terms say so. Apple's rating is about what's in the app, and that's separate.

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

## App Privacy

**Yes, we collect data.** Tick exactly these. All of them are **linked** to the person, and **none** is used for tracking. Use **App Functionality** for each one, except where it says Analytics.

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

If the build has crash reporting on (`EXPO_PUBLIC_SENTRY_DSN`), add **Crash Data**: App Functionality, not linked, not tracking. Leave everything else off.

## For the reviewer

**Notes** (2487 of 4000). With a service off, run `eas metadata:push` without its switch, or leave out its lines.

```text
WHAT IT IS
Rapidual picks up, washes, and returns laundry in part of Orange County, California: Irvine, Newport Beach, Corona del Mar, Newport Coast, Costa Mesa, and Huntington Beach. A driver also brings orders from stores the same day. One app holds the customer side and the driver side. Most people only ever see the customer side.

YOU DON'T NEED TO BE IN CALIFORNIA
The demo customer has an address in our area, so you can book from anywhere. To see what someone outside our area sees: sign out, tap "See prices and where we pick up," and type any other ZIP. That page needs no account.

TRY IT AS A CUSTOMER
1. Sign in with the demo customer. A pickup is already booked. Open Orders to follow it and see its bag tags.
2. Tap Book on Home, choose bags and a day, and confirm. A card is saved on the account. Booking doesn't charge it, and you can cancel from the order.
3. "Pick up now" asks a driver to come today. It runs 8 AM to 8 PM Pacific, and says so outside those hours.
4. Open Shop, choose a store, and add something to the cart. Stores keep their own hours. Please cancel the order after you look, because a real person shops for it.

TRY IT AS A DRIVER, FOR BACKGROUND LOCATION
The driver's sign-in is in the attachment. Open Account, switch to Drive, and tap Go online. Location is asked for there, "While Using" only. Customers on that driver's route see where the driver is, also while the driver is in a maps app, until the driver taps Go offline. Customers are never asked for their location. A recording is attached.

PAYMENTS: PHYSICAL GOODS AND SERVICES, GUIDELINE 3.1.3(e)
Everything sold is used outside the app: laundry washed at our plant, goods from stores, and delivery to a door. A tip goes to the driver who came. So we take cards through Stripe, not In-App Purchase. Apple Pay, where you see it, is the same Stripe card payment. There is nothing digital for sale, no subscription to app features, and no link to pay somewhere else.

DELETE AN ACCOUNT, GUIDELINE 5.1.1(v)
Account, then Delete account at the bottom. No call or email. The demo customer has a pickup booked, so the app asks it to wait until the bags are home. To see a deletion finish, sign up with a new email and delete that account.

SIGNING IN
Email, Sign in with Apple, or Google. Prices and our service area can be seen without an account. An account is needed to book, because a driver comes to an address.

Questions during review: (714) 321-1421, 8 AM to 8 PM Pacific, every day.
```

**Contact:** your name, the phone (714) 321-1421, and an email you read.

### The two accounts

No sign-in is written here, or anywhere in this repository. You make both in the app, and type them into App Store Connect yourself. The steps are in [app-store-review.md](../app-store-review.md), section 2.

| | Customer | Driver |
| --- | --- | --- |
| Where the sign-in goes | App Review Information, the sign-in boxes | A text file attached there |
| Made with | A new email you can read | A second one |
| Needs | An address in 92660, a card, and one booked pickup | `is_driver` on, license and insurance dates if `document_gate` is on, and that same pickup assigned |
| Shows Apple | Booking, prices, Orders, bag tags, and the Shop | Why the app asks for location in the background |
| After the review | Cancel the pickup. Nothing was charged | Turn `is_driver` off |

Attach a one-minute recording of a driver going online and opening Apple Maps. Keep someone watching Admin while Apple looks, because a reviewer may place a real order.

## Pictures

[screenshots.md](screenshots.md).
