import type { Metadata } from "next";
import { MailingAddress } from "@/components/MailingAddress";
import {
  COMPANY_NAME,
  SEARCH_WORD_RETENTION_DAYS,
  SUPPORT_EMAIL,
  SUPPORT_HOURS,
  SUPPORT_MAIL,
  SUPPORT_PHONE,
  SUPPORT_TEL,
} from "@/lib/company";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "What Rapidual collects, why, who sees it, how long we keep it, and how to delete it.",
};

export default function PrivacyPage() {
  return (
    <article className="wrap legal" style={{ padding: "36px 0" }}>
      <h1>Privacy Policy</h1>
      <p>Last updated December 31, 2026.</p>

      <h2>Who we are</h2>
      <p>
        {COMPANY_NAME} runs laundry pickup and store delivery in Orange County, California.
        This page covers the iPhone app and rapidual.com.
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

      <h2>Why we collect it</h2>
      <p>
        To pick up, wash, buy, and deliver what you ordered, to charge the right amount, to tell you how it&apos;s going, to pay drivers,
        to fix problems, and to stop fraud. That&apos;s all we use it for.
      </p>

      <h2>Who sees it</h2>
      <ul>
        <li>Your driver sees your name, address, phone number, door notes, and bag count, until two days after the stop is done.</li>
        <li>WashHQ sees your bags and how you like them washed.</li>
        <li>A store sees what to pack. It doesn&apos;t see who ordered or where it goes.</li>
        <li>Anyone you send a tracking link to sees how your order is going, and the driver on a map.</li>
        <li>We give information to the police or a court only when the law requires it.</li>
      </ul>

      <h2>Search History retention</h2>
      <p>
        Words typed in Shop are kept for {SEARCH_WORD_RETENTION_DAYS} days as anonymous search words, then deleted.
        A store may see that a word was searched once three people have looked for it. The store never sees who searched.
        This Search History is used for analytics, not to track you across other companies&apos; apps or sites.
      </p>

      <h2>Who processes data for us</h2>
      <ul>
        <li>Supabase: accounts, orders, and stored photos.</li>
        <li>Stripe: cards, charges, and store payouts. Its card form also tells Stripe how it was used.</li>
        <li>Mapbox: maps, address search, and drive times.</li>
        <li>Expo and Apple: push notifications to the iPhone app.</li>
      </ul>

      <h2>How long we keep it</h2>
      <ul>
        <li>Your account details stay while you have an account.</li>
        <li>A gate code is wiped from an order when the stop is done. It stays on your saved address until you take it off.</li>
        <li>When you delete your account, we delete your name, phone, email, addresses, notes, photos, messages, ratings, and saved cards.</li>
        <li>We keep orders, amounts, tax, tips, dates, and ZIP codes for our tax records, with no name on them. Drivers&apos; pay records and accident reports are kept as the law requires.</li>
      </ul>

      <h2>Driver location</h2>
      <p>
        A driver shares location only while online on a Rapidual route, so customers on that route can see progress.
        Sharing stops when the driver goes offline. We do not sell location data.
      </p>

      <h2>What we don&apos;t do</h2>
      <p>We don&apos;t sell your personal information, share it for advertising, or track you across other companies&apos; apps and websites.</p>

      <h2>Your choices</h2>
      <ul>
        <li>See or fix your details in the app, under Account.</li>
        <li>Delete your account at the bottom of Account. It takes a minute, and you don&apos;t need to call.</li>
        <li>Ask us for a copy of what we have, or to correct or delete it, at <a href={SUPPORT_MAIL}>{SUPPORT_EMAIL}</a>. These are your rights in California, and using them never changes your price or service.</li>
        <li>Turn notifications off in iPhone Settings.</li>
      </ul>

      <h2>Children</h2>
      <p>Rapidual is for people 18 and older. If a child made an account, tell us and we&apos;ll delete it.</p>

      <h2>If this changes</h2>
      <p>We&apos;ll change the date at the top. If it&apos;s a change that matters, we&apos;ll tell you in the app or by email first.</p>

      <h2>Contact</h2>
      <p>
        <a href={SUPPORT_TEL}>{SUPPORT_PHONE}</a> · <a href={SUPPORT_MAIL}>{SUPPORT_EMAIL}</a> · {SUPPORT_HOURS}<br />
        {COMPANY_NAME}, <MailingAddress />
      </p>
    </article>
  );
}
