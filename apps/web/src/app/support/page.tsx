import type { Metadata } from "next";
import Link from "next/link";
import { MailingAddress } from "@/components/MailingAddress";
import {
  CARE_WINDOW_HOURS,
  CLOSED_HOLIDAYS,
  COMPANY_NAME,
  DAMAGE_CAP_USD,
  FREE_CANCEL_MINUTES,
  ON_DEMAND_HOURS,
  PILOT_ZIPS,
  PROHIBITED_ITEMS,
  SCHEDULED_HOURS,
  SUPPORT_EMAIL,
  SUPPORT_HOURS,
  SUPPORT_MAIL,
  SUPPORT_PHONE,
  SUPPORT_TEL,
  serviceAreaCityList,
} from "@/lib/company";

export const metadata: Metadata = {
  title: "Help and Support",
  description: "Call or email Rapidual, and quick answers about laundry pickups, store orders, and your account.",
};

export default function SupportPage() {
  return (
    <article className="wrap legal" style={{ padding: "36px 0" }}>
      <h1>Help and Support</h1>
      <p>A person answers, every day we&apos;re open.</p>
      <p>
        Phone: <a href={SUPPORT_TEL}>{SUPPORT_PHONE}</a><br />
        Email: <a href={SUPPORT_MAIL}>{SUPPORT_EMAIL}</a><br />
        Hours: {SUPPORT_HOURS}<br />
        Mail: {COMPANY_NAME}, <MailingAddress />
      </p>

      <h2>Where and when we drive</h2>
      <p>We serve {serviceAreaCityList()}: {PILOT_ZIPS.length} residential ZIP codes.</p>
      <ul>
        <li>On-demand: {ON_DEMAND_HOURS}. Closed {CLOSED_HOLIDAYS}.</li>
        <li>Scheduled pickups: {SCHEDULED_HOURS}. No Saturday pickups. Friday pickups return Monday.</li>
      </ul>

      <h2>Your order</h2>
      <h3>Where is it?</h3>
      <p>Open Orders in the app and tap your order. Notifications tell you at each step, if they&apos;re on.</p>
      <h3>Can I cancel?</h3>
      <p>
        Yes, from the order. A scheduled pickup is free to cancel until a driver has it. Pick up now is free until {FREE_CANCEL_MINUTES} minutes
        after you get a driver, and then the app shows any fee before you confirm. A store order can be canceled until we start buying it.
      </p>
      <h3>My laundry isn&apos;t right</h3>
      <p>
        Ask for a free rewash or a full refund within {CARE_WINDOW_HOURS} hours of delivery.
        Lost or damaged items are covered up to ${DAMAGE_CAP_USD} per order. Tell us from the order, or call.
      </p>
      <h3>Something from a store is wrong or missing</h3>
      <p>Open the order, tap Something&apos;s wrong, pick the items, and add a photo if it helps.</p>
      <h3>Why is there a hold on my card?</h3>
      <p>
        For store orders and Pick up now, your bank holds the estimate first. We charge the real amount when it&apos;s done, and the rest goes
        back. Some banks take a few days to show it.
      </p>

      <h2>What not to send</h2>
      <ul>
        {PROHIBITED_ITEMS.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>

      <h2>Your account</h2>
      <h3>How do I delete it?</h3>
      <p>In the app, open Account and tap Delete account at the bottom. If you can&apos;t get in, email us from the address on the account.</p>
      <h3>What do you do with my information?</h3>
      <p>It&apos;s in our <Link href="/privacy">Privacy Policy</Link>. The rules for orders are in our <Link href="/terms">Terms of Service</Link>.</p>
    </article>
  );
}
