"use client";

import { useMemo, useState } from "react";
import { bagQuote, formatUsdFromCents } from "@/lib/company";

const LADDER = [1, 2, 3, 4, 5] as const;

export function BagCalculator() {
  const [bags, setBags] = useState(3);
  const quote = useMemo(() => bagQuote(bags), [bags]);

  return (
    <section className="panel" aria-labelledby="pricing-heading">
      <h2 id="pricing-heading">Bag pricing</h2>
      <p className="muted">Wash, dry, fold, pickup, and return. The more bags, the lower the price of every bag. Charged after WashHQ counts them.</p>
      <div className="stepper" style={{ margin: "16px 0" }}>
        <button type="button" aria-label="Fewer bags" onClick={() => setBags((n) => Math.max(1, n - 1))}>−</button>
        <div>
          <div className="metric" aria-live="polite">{bags} {bags === 1 ? "bag" : "bags"}</div>
          <div className="fine">Tap to change the count</div>
        </div>
        <button type="button" aria-label="More bags" onClick={() => setBags((n) => Math.min(12, n + 1))}>+</button>
      </div>
      <div className="grid-2">
        <div className="card">
          <div className="fine">Price per bag</div>
          <div className="metric">{formatUsdFromCents(quote.perBagCents)}</div>
        </div>
        <div className="card">
          <div className="fine">Order total</div>
          <div className="metric">{formatUsdFromCents(quote.totalCents)}</div>
        </div>
      </div>
      <ol className="ladder" style={{ marginTop: 16, padding: 0 }}>
        {LADDER.map((count) => {
          const row = bagQuote(count);
          const active = bags === count || (count === 5 && bags >= 5);
          return (
            <li key={count} className={`rung${active ? " active" : ""}`}>
              <span>{count === 5 ? "5+ bags" : `${count} ${count === 1 ? "bag" : "bags"}`}</span>
              <span>{formatUsdFromCents(row.perBagCents)} / bag</span>
              <span>{formatUsdFromCents(row.totalCents)}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
