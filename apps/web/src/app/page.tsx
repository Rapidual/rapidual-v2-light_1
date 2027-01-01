import { AppCta } from "@/components/AppCta";
import { BagCalculator } from "@/components/BagCalculator";
import { MilesPanel } from "@/components/MilesPanel";
import { ZipChecker } from "@/components/ZipChecker";
import {
  CLOSED_HOLIDAYS,
  ON_DEMAND_HOURS,
  PILOT_ZIPS,
  SCHEDULED_HOURS,
  serviceAreaCityList,
} from "@/lib/company";

export default function HomePage() {
  return (
    <div className="wrap">
      <section className="hero">
        <p className="kicker">Orange County pilot · iPhone</p>
        <h1>One driver. Laundry and local stores. The same route.</h1>
        <p className="lede">
          Rapidual is Rapid + Dual. A gig driver already heading through {serviceAreaCityList()} can pick up laundry
          and drop off a neighborhood store order on one trip.
        </p>
        <div className="btn-row">
          <a className="btn btn-primary" href="#pricing">See bag prices</a>
          <a className="btn btn-secondary" href="/retailers">I run a local store</a>
        </div>
      </section>

      <section className="section grid-3">
        <article className="card">
          <h3>Same-day local retail</h3>
          <p className="muted">Shoppers order from an independent store. The driver who is already nearby picks it up and brings it to the door.</p>
        </article>
        <article className="card">
          <h3>WashHQ laundry</h3>
          <p className="muted">Leave bags at the door. We scan every bag, count them at WashHQ, wash, dry, fold, and bring them back.</p>
        </article>
        <article className="card">
          <h3>One combined route</h3>
          <p className="muted">The dual load is the point: laundry pickup and return share the van with store deliveries instead of sending a second car.</p>
        </article>
      </section>

      <section className="section" id="pricing">
        <BagCalculator />
      </section>

      <section className="section">
        <ZipChecker />
      </section>

      <section className="section panel">
        <h2>Hours</h2>
        <p>On-demand pickup runs {ON_DEMAND_HOURS} in the {PILOT_ZIPS.length} pilot ZIP codes. Closed {CLOSED_HOLIDAYS}.</p>
        <p>Scheduled pickups run {SCHEDULED_HOURS}. There are no Saturday pickups. Friday pickups come back Monday.</p>
      </section>

      <MilesPanel />

      <section className="section">
        <AppCta heading="Join the iPhone pilot" />
      </section>
    </div>
  );
}
