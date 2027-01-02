/**
 * The App Store listing, for `eas metadata:push`. This is the only copy of the text:
 * docs/app-store-listing.md explains it, and __tests__/store-listing.test.ts checks
 * Apple's length limits and our own facts.
 *
 * Apple's reviewer needs a sign-in. It's read from the shell that runs the push, by name:
 *   APP_REVIEW_FIRST_NAME, APP_REVIEW_LAST_NAME, APP_REVIEW_CONTACT_EMAIL,
 *   APP_REVIEW_EMAIL, APP_REVIEW_PASSWORD
 * Never write a value here.
 */
const { readFileSync } = require("fs");

/** The phone number lives in one place. */
const phone = /SUPPORT_PHONE = "([^"]+)"/.exec(readFileSync(require.resolve("../../packages/shared/src/support.ts"), "utf8"))[1];

/**
 * Two services are switched on in Admin, not in the build. Apple rejects a listing that promises something the reviewer
 * can't find, so each paragraph goes in only when you say that service is on: APP_LISTING_STORES=on, APP_LISTING_PICKUP_NOW=on.
 */
const env = process.env;
const stores = env.APP_LISTING_STORES === "on", now = env.APP_LISTING_PICKUP_NOW === "on";

const extra = [
  now && `PICK UP NOW
Need it gone today? Ask for a driver 8 AM to 8 PM, every day but Christmas and New Year's Day. You see the whole price first.`,
  stores && `SAME-DAY STORES
Order from stores you know. We shop for it, and a driver brings it that day. You pay the store's receipt plus delivery: $5.99, or $3.99 when it rides with your laundry.`,
].filter(Boolean).map((words) => `\n\n${words}`).join("");

const description = `Rapidual picks up your laundry, washes it, and brings it back the next weekday.

HOW IT WORKS
Pick a day. Leave your bags at the door. We scan every bag, count them at WashHQ, and bring them back clean.

CLEAR PRICES
$7 for one bag, down to $5 a bag for five or more. You see the price before you book. Your card is charged after we count your bags, never before.

ALWAYS KNOW WHERE IT IS
Every bag has its own tag. See each scan, and see your driver on the map while they're on the way.

NO SUBSCRIPTION
Book when you need it.

Pickups run Monday to Friday, 8 AM to 6 PM, in parts of Orange County, California. Friday pickups come back Monday. Your ZIP decides which days.${extra}

Need a hand? Call us 8 AM to 8 PM, every day.`;

const notes = `WHAT IT IS
Rapidual picks up, washes, and returns laundry in part of Orange County, California: Irvine, Newport Beach, Corona del Mar, Newport Coast, Costa Mesa, and Huntington Beach.${stores ? " A driver also brings orders from stores the same day." : ""} One app holds the customer side and the driver side. Most people only ever see the customer side.

YOU DON'T NEED TO BE IN CALIFORNIA
The demo customer has an address in our area, so you can book from anywhere. To see what someone outside our area sees: sign out, tap "See prices and where we pick up," and type any other ZIP. That page needs no account.

TRY IT AS A CUSTOMER
1. Sign in with the demo customer. A pickup is already booked. Open Orders to follow it and see its bag tags.
2. Tap Book on Home, choose bags and a day, and confirm. A card is saved on the account. Booking doesn't charge it, and you can cancel from the order.${now ? '\n3. "Pick up now" asks a driver to come today. It runs 8 AM to 8 PM Pacific, and says so outside those hours.' : ""}${stores ? `\n${now ? 4 : 3}. Open Shop, choose a store, and add something to the cart. Stores keep their own hours. Please cancel the order after you look, because a real person shops for it.` : ""}

TRY IT AS A DRIVER, FOR BACKGROUND LOCATION
The driver's sign-in is in the attachment. Open Account, switch to Drive, and tap Go online. Location is asked for there, "While Using" only. Customers on that driver's route see where the driver is, also while the driver is in a maps app, until the driver taps Go offline. Customers are never asked for their location. A recording is attached.

PAYMENTS: PHYSICAL GOODS AND SERVICES, GUIDELINE 3.1.3(e)
Everything sold is used outside the app: laundry washed at our plant${stores ? ", goods from stores," : ""} and delivery to a door. A tip goes to the driver who came. So we take cards through Stripe, not In-App Purchase. Apple Pay, where you see it, is the same Stripe card payment. There is nothing digital for sale, no subscription to app features, and no link to pay somewhere else.

DELETE AN ACCOUNT, GUIDELINE 5.1.1(v)
Account, then Delete account at the bottom. No call or email. The demo customer has a pickup booked, so the app asks it to wait until the bags are home. To see a deletion finish, sign up with a new email and delete that account.

SIGNING IN
Email, Sign in with Apple, or Google. Prices and our service area can be seen without an account. An account is needed to book, because a driver comes to an address.

Questions during review: ${phone}, 8 AM to 8 PM Pacific, every day.`;

/** @type {import("eas-cli/build/metadata/config/schema").ConfigSchema} */
module.exports = {
  configVersion: 0,
  apple: {
    version: "1.2.0",
    copyright: "2027 Rapidual, Inc.",
    categories: ["LIFESTYLE", "SHOPPING"],
    // You press the button on release day, and it reaches people over seven days.
    release: { automaticRelease: false, phasedRelease: true },
    info: {
      "en-US": {
        title: "Rapidual",
        // The same words people see first in the app, once stores are on to back them up.
        subtitle: stores ? "Laundry and errands, one trip" : "Laundry picked up in OC",
        promoText: "Book a pickup in Newport Beach, Costa Mesa, Irvine, or Huntington Beach. $7 a bag, down to $5 with more bags. No subscription.",
        description,
        keywords: ["laundry", "wash", "fold", "pickup", "delivery", "laundromat", "Orange County", "Newport Beach", "Irvine", "Costa Mesa"],
        releaseNotes: "See every bag scan as it happens. Watch your driver on the map, and know when their signal drops. Book again in a tap. And if you lose your connection, nothing gets booked twice.",
        supportUrl: "https://rapidual.com/support",
        marketingUrl: "https://rapidual.com",
        privacyPolicyUrl: "https://rapidual.com/privacy",
      },
    },
    review: {
      firstName: env.APP_REVIEW_FIRST_NAME ?? "",
      lastName: env.APP_REVIEW_LAST_NAME ?? "",
      email: env.APP_REVIEW_CONTACT_EMAIL ?? "",
      phone,
      demoUsername: env.APP_REVIEW_EMAIL ?? "",
      demoPassword: env.APP_REVIEW_PASSWORD ?? "",
      demoRequired: true,
      notes,
    },
  },
};
