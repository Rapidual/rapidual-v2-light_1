import type { Metadata } from "next";
import {
  COMPANY_ADDRESS,
  COMPANY_NAME,
  SEARCH_WORD_RETENTION_DAYS,
  SUPPORT_EMAIL,
  SUPPORT_HOURS,
  SUPPORT_PHONE,
} from "@/lib/company";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How Rapidual, Inc. collects and uses information.",
};

export default function PrivacyPage() {
  return (
    <article className="wrap legal" style={{ padding: "36px 0" }}>
      <h1>Privacy Policy</h1>
      <p>Last updated December 27, 2026. {COMPANY_NAME}, {COMPANY_ADDRESS}.</p>

      <h2>Who we are</h2>
      <p>
        {COMPANY_NAME} runs laundry pickup and store delivery in Orange County, California.
        Contact {SUPPORT_EMAIL} or {SUPPORT_PHONE}, {SUPPORT_HOURS}.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>Account details: name, email, phone number, and pickup address. If you sign in with Apple or Google, they give us your name and email.</li>
        <li>Order details: bag counts, wash preferences, delivery notes, ratings, and problem reports.</li>
        <li>Photos of bags, reported problems, proof of delivery, driver documents, and store products.</li>
        <li>Payment: Stripe collects the card. Rapidual keeps the brand, last four digits, and Stripe references, including one that shows when two accounts use the same card.</li>
        <li>Precise location: a confirmed pickup pin, and an online driver&apos;s position while they are on a route. Customers are not asked for location to order.</li>
        <li>Device ID: the push token used to send order notifications through Expo.</li>
        <li>Search History: words typed in Shop. See the retention notice below.</li>
        <li>Drivers: car, plate, license and insurance dates, documents, hours, miles, pay, and any accident report.</li>
        <li>Tips from a shared tracking link: the amount and the time. To stop fraud, we keep a scrambled form of the network address for 7 days.</li>
      </ul>

      <h2>Search History retention</h2>
      <p>
        Words typed in Shop are kept for {SEARCH_WORD_RETENTION_DAYS} days as anonymous search words, then deleted.
        A store may see that a word was searched once three people have looked for it. The store never sees who searched.
        This Search History is used for analytics, not to track you across other companies&apos; apps or sites.
      </p>

      <h2>Who processes data for us</h2>
      <ul>
        <li>Supabase — accounts, orders, and stored photos.</li>
        <li>Stripe — cards, charges, and store payouts. Its card form also tells Stripe how it was used.</li>
        <li>Mapbox — maps, address search, and drive times.</li>
        <li>Expo and Apple — push notifications to the iPhone app.</li>
      </ul>

      <h2>Driver location</h2>
      <p>
        A driver shares location only while online on a Rapidual route, so customers on that route can see progress.
        Sharing stops when the driver goes offline. We do not sell location data.
      </p>

      <h2>What we don&apos;t do</h2>
      <p>We don&apos;t sell your personal information, share it for advertising, or track you across other companies&apos; apps and websites.</p>

      <h2>Your choices</h2>
      <p>
        You can ask to access, correct, or delete your account by writing {SUPPORT_EMAIL} or using Delete account in the app.
        We keep records we must keep for tax, fraud, or unfinished orders.
      </p>
    </article>
  );
}
