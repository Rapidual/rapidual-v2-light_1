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

const description = `Rapidual picks up your laundry, washes it, and brings it back the next weekday.

HOW IT WORKS
Pick a day. Leave your bags at the door. We scan every bag, count them at WashHQ, and bring them back clean.

CLEAR PRICES
$7 for one bag, down to $5 a bag for five or more. You see the price before you book. Your card is charged after we count your bags, never before.

ALWAYS KNOW WHERE IT IS
Every bag has its own tag. See each scan, and see your driver on the map while they're on the way.

NO SUBSCRIPTION
Book when you need it.

Pickups run Monday to Friday, 8 AM to 6 PM, in parts of Orange County, California. Friday pickups come back Monday. Your ZIP decides which days.

Need a hand? Call us 8 AM to 8 PM, every day.`;

const notes = `Rapidual picks up, washes, and returns laundry in Newport Beach, Costa Mesa, Irvine, and Huntington Beach, California. The customer account has an address in the service area, so you can book from anywhere.

The driver account shows background location. Its sign-in is in the attachment. Open Account, switch to Drive, and tap Go online. Location is asked for there, "While Using" only. The driver's position is shared with customers on their route, also while the driver is in a maps app, until they tap Go offline. Customers are never asked for their location.

Payments use Stripe because Rapidual sells a physical service, not digital content.

To delete an account, open Account and tap Delete account at the bottom. The customer account has a pickup booked, so the app asks it to wait until the bags are home. To see a deletion, sign up with a new email and delete that account.`;

const env = process.env;
/** @type {import("eas-cli/build/metadata/config/schema").ConfigSchema} */
module.exports = {
  configVersion: 0,
  apple: {
    version: "1.2.0",
    copyright: "2026 Rapidual, Inc.",
    categories: ["LIFESTYLE", "SHOPPING"],
    // You press the button on release day, and it reaches people over seven days.
    release: { automaticRelease: false, phasedRelease: true },
    info: {
      "en-US": {
        title: "Rapidual",
        subtitle: "Laundry picked up in OC",
        promoText: "Book a pickup in Newport Beach, Costa Mesa, Irvine, or Huntington Beach. $7 a bag, down to $5 with more bags. No subscription.",
        description,
        keywords: ["laundry", "wash", "fold", "pickup", "delivery", "laundromat", "Orange County", "Newport Beach", "Irvine", "Costa Mesa"],
        releaseNotes: "See every bag scan as it happens. Watch your driver on the map, and know when their signal drops. Book again in a tap. And if you lose your connection, nothing gets booked twice.",
        supportUrl: "https://rapidual.com/support",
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
