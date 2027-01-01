import type { Metadata } from "next";
import {
  BAG_CAP_LB,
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
  SUPPORT_PHONE,
  formatUsdFromCents,
  bagQuote,
} from "@/lib/company";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "Rapidual laundry and local delivery terms.",
};

export default function TermsPage() {
  return (
    <article className="wrap legal" style={{ padding: "36px 0" }}>
      <h1>Terms of Service</h1>
      <p>Last updated December 26, 2026. These terms are between you and {COMPANY_NAME}, {COMPANY_ADDRESS}.</p>

      <h2>The service</h2>
      <p>
        Rapidual picks up laundry, washes it at WashHQ, and returns it. The same neighborhood routes can also carry
        same-day orders from local stores. You order in the Rapidual iPhone app, in {PILOT_ZIPS.length} Orange County ZIP codes.
      </p>

      <h2>Hours</h2>
      <ul>
        <li>On-demand service runs {ON_DEMAND_HOURS} in those ZIP codes. Closed {CLOSED_HOLIDAYS}.</li>
        <li>Scheduled pickups run {SCHEDULED_HOURS}. There are no Saturday pickups. Friday pickups return Monday.</li>
      </ul>

      <h2>Laundry prices</h2>
      <p>Laundry is priced per bag, with pickup and return included. There is no subscription.</p>
      <ul>
        {[1, 2, 3, 4, 5].map((bags) => {
          const quote = bagQuote(bags);
          return (
            <li key={bags}>
              {bags === 5 ? "5+ bags" : `${bags} ${bags === 1 ? "bag" : "bags"}`}: {formatUsdFromCents(quote.perBagCents)} per bag
              ({formatUsdFromCents(quote.totalCents)} {bags === 5 ? "for 5 bags" : "total"})
            </li>
          );
        })}
      </ul>
      <p>Each bag is capped at {BAG_CAP_LB} lb. Your card is saved when you schedule and charged after WashHQ counts the bags that went out.</p>

      <h2>Guarantee</h2>
      <p>
        If the laundry is not right, ask for a free rewash or a full refund within {CARE_WINDOW_HOURS} hours of delivery.
        Lost or damaged items are covered up to ${DAMAGE_CAP_USD} per order.
      </p>

      <h2>Prohibited items</h2>
      <p>Do not put these in a Rapidual bag:</p>
      <ul>
        {PROHIBITED_ITEMS.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>

      <h2>Store orders</h2>
      <p>
        Marketplace checkout is offered only for approved live stores. Alcohol, tobacco, prescriptions, hot food, and furniture
        are not sold at launch. A store sees what to pack. It does not see who ordered or where it goes.
      </p>

      <h2>Contact</h2>
      <p>
        {SUPPORT_PHONE} · {SUPPORT_EMAIL}. California law governs these terms.
      </p>
    </article>
  );
}
