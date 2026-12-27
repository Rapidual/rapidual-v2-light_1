"use client";

import { useEffect, useState } from "react";
import { WASHHQ_PLACEHOLDER_LABEL } from "@/lib/company";
import { measuringMiles } from "@/lib/miles";

/** "Coming soon" until the server says WashHQ's real address is set. Then this changes by itself, with nothing to build. */
export function MilesPanel() {
  const [measuring, setMeasuring] = useState(false);
  useEffect(() => {
    let gone = false;
    void measuringMiles().then((yes) => { if (!gone) setMeasuring(yes); });
    return () => { gone = true; };
  }, []);
  const word = measuring ? "Measuring" : "Coming soon";
  return (
    <section className="section panel">
      <h2>Miles and CO₂</h2>
      <p className="muted">
        {measuring
          ? "We measure miles and CO₂ from the routes our drivers really drive. Customers see their own in the app, after a route that carried their laundry and a store order together."
          : `We only publish miles saved and CO₂ saved from measured routes after the real WashHQ street address is set. Until then, routing may use the ${WASHHQ_PLACEHOLDER_LABEL} placeholder for ETAs. Customer figures stay unpublished.`}
      </p>
      <div className="grid-2" style={{ marginTop: 16 }}>
        <div className="card"><div className="fine">Miles saved</div><div className="metric">{word}</div></div>
        <div className="card"><div className="fine">CO₂ saved</div><div className="metric">{word}</div></div>
      </div>
    </section>
  );
}
