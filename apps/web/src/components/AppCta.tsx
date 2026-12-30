import { SUPPORT_EMAIL, SUPPORT_PHONE, appStoreUrl, testFlightUrl } from "@/lib/company";

export function AppCta({ heading = "Get the iPhone app" }: { heading?: string }) {
  const store = appStoreUrl(), href = testFlightUrl();
  const call = <a className="btn btn-secondary" href={`tel:+1${SUPPORT_PHONE.replace(/\D/g, "")}`}>Call {SUPPORT_PHONE}</a>;
  if (store) {
    return (
      <section className="panel">
        <h2>Get the iPhone app</h2>
        <p className="muted">Free on the App Store. Book a pickup, and follow your bags to WashHQ and back.</p>
        <div className="btn-row"><a className="btn btn-accent" href={store}>Open the App Store</a>{call}</div>
      </section>
    );
  }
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
        {call}
      </div>
      {!href ? <p className="fine">A public TestFlight link is not published on this site yet. Email {SUPPORT_EMAIL} and we will send the invite.</p> : null}
    </section>
  );
}
