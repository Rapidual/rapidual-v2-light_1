import type { Metadata } from "next";
import { RetailerForm } from "@/components/RetailerForm";
import { PILOT_ZIPS, SCHEDULED_HOURS, serviceAreaCityList } from "@/lib/company";

export const metadata: Metadata = {
  title: "For local retailers",
  description: "Same-day local delivery for independent Orange County stores, on Rapidual laundry routes.",
};

export default function RetailersPage() {
  return (
    <div className="wrap">
      <section className="hero">
        <p className="kicker">Independent OC stores</p>
        <h1>Same-day delivery, without becoming a warehouse brand.</h1>
        <p className="lede">
          Amazon wins on speed. Rapidual already drives {serviceAreaCityList()} for laundry.
          A store stop on that route can put your bag at a neighbor&apos;s door the same day.
        </p>
      </section>

      <section className="section grid-3">
        <article className="card">
          <h3>Your name, in type</h3>
          <p className="muted">Store names appear as clean typography. We do not use a third-party logo unless you give written permission.</p>
        </article>
        <article className="card">
          <h3>Door QR</h3>
          <p className="muted">Print a Rapidual QR poster for the door or counter. A shopper scans it and lands on your store page, then opens the iPhone app.</p>
        </article>
        <article className="card">
          <h3>You keep the shop</h3>
          <p className="muted">You set prices, hours, and what is in stock. Drivers pick up packed orders. Customers never need a second app for every store.</p>
        </article>
      </section>

      <section className="section panel">
        <h2>How onboarding works</h2>
        <ol>
          <li>Send the inquiry below, or call us. We confirm the store is in the {PILOT_ZIPS.length}-ZIP pilot.</li>
          <li>Apply in the Rapidual iPhone app when partner applications are open. Add hours, address, and products.</li>
          <li>An admin reviews the store. Shoppers see it only after approval. Nothing is listed from a seed file.</li>
          <li>Print the door QR from <code>rapidual.com/store/your-store/qr</code> once your slug is set.</li>
        </ol>
        <p className="muted">Scheduled laundry routes run {SCHEDULED_HOURS}. Marketplace checkout stays off until a real partner is approved.</p>
      </section>

      <section className="section">
        <RetailerForm />
      </section>
    </div>
  );
}
