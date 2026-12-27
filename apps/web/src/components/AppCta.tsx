import { SUPPORT_EMAIL, SUPPORT_PHONE, testFlightUrl } from "@/lib/company";

export function AppCta({ heading = "Get the iPhone app" }: { heading?: string }) {
  const href = testFlightUrl();
  return (
    <section className="panel">
      <h2>{heading}</h2>
      <p className="muted">The Orange County pilot is iPhone only. Android is not in this launch.</p>
      <div className="btn-row">
        {href ? (
          <a className="btn btn-accent" href={href}>Open TestFlight</a>
        ) : (
          <a className="btn btn-accent" href={`mailto:${SUPPORT_EMAIL}?subject=Rapidual%20TestFlight`}>Ask for a TestFlight invite</a>
        )}
        <a className="btn btn-secondary" href={`tel:+1${SUPPORT_PHONE.replace(/\D/g, "")}`}>Call {SUPPORT_PHONE}</a>
      </div>
      {!href ? <p className="fine">A public TestFlight link is not published on this site yet. Email {SUPPORT_EMAIL} and we will send the invite.</p> : null}
    </section>
  );
}
