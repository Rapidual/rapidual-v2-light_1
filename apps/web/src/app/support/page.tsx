import type { Metadata } from "next";
import {
  CARE_WINDOW_HOURS,
  CLOSED_HOLIDAYS,
  COMPANY_ADDRESS,
  COMPANY_NAME,
  DAMAGE_CAP_USD,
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
  description: "Call or email Rapidual support.",
};

export default function SupportPage() {
  return (
    <article className="wrap legal" style={{ padding: "36px 0" }}>
      <h1>Help and Support</h1>
      <p>
        {COMPANY_NAME}<br />
        {COMPANY_ADDRESS}
      </p>
      <p>
        Phone: <a href={SUPPORT_TEL}>{SUPPORT_PHONE}</a><br />
        Email: <a href={SUPPORT_MAIL}>{SUPPORT_EMAIL}</a><br />
        Hours: {SUPPORT_HOURS}
      </p>

      <h2>Where and when we drive</h2>
      <p>We serve {serviceAreaCityList()}: {PILOT_ZIPS.length} residential ZIP codes.</p>
      <ul>
        <li>On-demand: {ON_DEMAND_HOURS}. Closed {CLOSED_HOLIDAYS}.</li>
        <li>Scheduled pickups: {SCHEDULED_HOURS}. No Saturday pickups. Friday pickups return Monday.</li>
      </ul>

      <h2>If something is wrong</h2>
      <p>
        Ask for a free rewash or a full refund within {CARE_WINDOW_HOURS} hours of delivery.
        Lost or damaged items are covered up to ${DAMAGE_CAP_USD} per order. Call or email with the order details.
      </p>

      <h2>What not to send</h2>
      <ul>
        {PROHIBITED_ITEMS.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>

      <h2>The iPhone app</h2>
      <p>Use the Rapidual iPhone app to book, follow your driver, and order from stores. To delete your account, open Account in the app and tap Delete account at the bottom.</p>
    </article>
  );
}
