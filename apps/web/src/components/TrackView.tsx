"use client";

import { useEffect, useState } from "react";
import { TRACK_STEPS, isOrderId, type TrackLookup } from "@/lib/track";
import { SUPPORT_EMAIL, SUPPORT_PHONE, SUPPORT_TEL } from "@/lib/company";

export function TrackView({ orderId }: { orderId: string }) {
  const [state, setState] = useState<TrackLookup | { status: "loading" }>(
    isOrderId(orderId) ? { status: "loading" } : { status: "invalid" },
  );

  useEffect(() => {
    if (!isOrderId(orderId)) return;
    let cancelled = false;
    fetch(`/api/track/${encodeURIComponent(orderId)}`)
      .then(async (response) => {
        const payload = (await response.json()) as TrackLookup;
        if (!cancelled) setState(payload);
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error", message: "Tracking is unavailable right now. Try again, or open the Rapidual iPhone app." });
      });
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  if (state.status === "loading") {
    return <p className="muted">Looking up this order…</p>;
  }

  if (state.status === "unconfigured") {
    return (
      <div className="panel">
        <h1>Tracking is not connected</h1>
        <p className="muted">Live tracking on this page is not connected yet. No sample order is shown.</p>
        <p>Open the Rapidual iPhone app for live tracking, or call <a href={SUPPORT_TEL}>{SUPPORT_PHONE}</a>.</p>
      </div>
    );
  }

  if (state.status === "invalid") {
    return (
      <div className="panel">
        <h1>That tracking link is not valid</h1>
        <p className="muted">Use the full order link from Rapidual. If you need help, email {SUPPORT_EMAIL}.</p>
      </div>
    );
  }

  if (state.status === "missing") {
    return (
      <div className="panel">
        <h1>We could not find that order</h1>
        <p className="muted">Public tracking only shows an order the server returns. If this link came from Rapidual, open the iPhone app or call {SUPPORT_PHONE}.</p>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="panel">
        <h1>Tracking did not load</h1>
        <p className="muted">{state.message}</p>
      </div>
    );
  }

  const current = TRACK_STEPS.findIndex((step) => step.stage === state.order.stage);
  return (
    <div className="panel">
      <p className="kicker">Live order</p>
      <h1>{state.order.stageLabel}</h1>
      <p className="muted">{state.order.bagCount} {state.order.bagCount === 1 ? "bag" : "bags"} · Order {state.order.id}</p>
      <ol className="progress">
        {TRACK_STEPS.map((step, index) => (
          <li key={step.stage} className={index < current ? "done" : index === current ? "now" : ""}>
            <span className="dot" aria-hidden="true" />
            <span>{step.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
