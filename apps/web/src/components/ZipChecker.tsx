"use client";

import { FormEvent, useState } from "react";
import { PILOT_ZIPS, SERVICE_AREA_ZIPS, checkPilotZip, serviceAreaCityList } from "@/lib/company";

export function ZipChecker() {
  const [value, setValue] = useState("");
  const [result, setResult] = useState<ReturnType<typeof checkPilotZip> | null>(null);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setResult(checkPilotZip(value));
  }

  return (
    <section className="panel" aria-labelledby="zip-heading">
      <h2 id="zip-heading">Pilot ZIP checker</h2>
      <p className="muted">Rapidual currently serves {PILOT_ZIPS.length} residential ZIP codes across {serviceAreaCityList()}.</p>
      <form onSubmit={onSubmit} className="stack" style={{ marginTop: 16 }}>
        <div className="field">
          <label htmlFor="zip">ZIP code</label>
          <input
            id="zip"
            name="zip"
            inputMode="numeric"
            autoComplete="postal-code"
            placeholder="92660"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </div>
        <button className="btn btn-primary" type="submit">Check this ZIP</button>
      </form>
      {result ? (
        <p className={result.eligible ? "ok" : "error"} role="status" style={{ marginTop: 12 }}>
          {result.zip == null
            ? "Enter a 5-digit ZIP or ZIP+4."
            : result.eligible
              ? `${result.zip} is in the pilot, in ${result.city}.`
              : `${result.zip} is outside the current Orange County pilot.`}
        </p>
      ) : null}
      <div style={{ marginTop: 16 }}>
        {Object.entries(SERVICE_AREA_ZIPS).map(([city, zips]) => (
          <div key={city} style={{ marginTop: 12 }}>
            <strong>{city}</strong>
            <ul className="zip-list">
              {zips.map((zip) => (
                <li key={zip}>{zip}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
