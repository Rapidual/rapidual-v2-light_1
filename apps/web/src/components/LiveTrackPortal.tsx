"use client";

import { useEffect, useMemo, useState } from "react";
import { TIP_PRESETS_CENTS, validateFeedback, type TrackingViewModel } from "@rapidual/tracking-link";
import { SUPPORT_EMAIL, SUPPORT_HOURS, SUPPORT_PHONE, SUPPORT_TEL } from "@/lib/company";
import { lookupLiveTrack, submitLiveTrackFeedback, type LiveTrackLookup } from "@/lib/liveTrack";

const POLL_MS = 10_000;

function money(cents: number): string {
  if (cents === 0) return "No tip";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function LiveTrackPortal({ token }: { token: string }) {
  const [state, setState] = useState<LiveTrackLookup | { status: "loading" }>({ status: "loading" });
  const [rating, setRating] = useState(0);
  const [tipCents, setTipCents] = useState(0);
  const [comment, setComment] = useState("");
  const [supportRequested, setSupportRequested] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      lookupLiveTrack(token).then((result) => {
        if (!cancelled) setState(result);
      });
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token]);

  const tracking = state.status === "ready" ? state.tracking : null;
  const current = useMemo(() => tracking?.timeline.findIndex((step) => step.state === "now") ?? -1, [tracking]);

  if (state.status === "loading") {
    return (
      <div className="track-shell">
        <p className="muted">Loading live tracking…</p>
      </div>
    );
  }

  if (state.status !== "ready" || !tracking) {
    const copy =
      state.status === "unconfigured"
        ? { title: "Tracking is not connected", body: "Live tracking on this page is not connected yet. No sample order is shown." }
        : state.status === "disabled"
          ? { title: "Public tracking is not open yet", body: "This shareable tracking page stays closed until Rapidual turns the link on." }
          : state.status === "expired"
            ? { title: "This tracking link has expired", body: "Shareable links stay open through delivery and a short window after. Ask the sender for a new link, or contact support." }
            : state.status === "missing"
              ? { title: "We could not find that order", body: "This link does not match a live order. If Rapidual sent it, contact support." }
              : state.status === "rate_limited"
                ? { title: "Too many refreshes", body: "Wait a moment, then open the link again." }
                : state.status === "invalid"
                  ? { title: "That tracking link is not valid", body: "Use the full tracking link from Rapidual." }
                  : { title: "Tracking did not load", body: state.status === "error" ? state.message : "Try again in a moment." };
    return (
      <div className="track-shell">
        <div className="panel">
          <h1>{copy.title}</h1>
          <p className="muted">{copy.body}</p>
          <p>
            Call <a href={SUPPORT_TEL}>{SUPPORT_PHONE}</a> · {SUPPORT_HOURS}
          </p>
        </div>
      </div>
    );
  }

  async function onSubmit() {
    const checked = validateFeedback({ rating, tipCents, comment, supportRequested });
    if (!checked.ok) {
      setSubmitMessage(checked.message);
      return;
    }
    const result = await submitLiveTrackFeedback(token, {
      rating: checked.rating,
      tipCents: checked.tipCents,
      comment: checked.comment ?? "",
      supportRequested: checked.supportRequested,
    });
    if (!result.ok) {
      setSubmitMessage(result.message);
      return;
    }
    setSaved(true);
    setDrawerOpen(false);
    setSubmitMessage("Thanks. Your rating is saved. Tips go 100% to the driver.");
  }

  return (
    <div className="track-shell">
      <section className="track-hero panel">
        <p className="kicker">{tracking.kind === "laundry" ? "Laundry" : "Local delivery"} · Live</p>
        <h1>{tracking.statusLabel}</h1>
        <p className="muted">
          {tracking.recipientName ? `${tracking.recipientName} · ` : ""}
          {tracking.addressLabel}
        </p>
        {tracking.driverFirstName ? <p className="fine">Driver {tracking.driverFirstName}</p> : null}
      </section>

      {tracking.eta ? (
        <section className="card track-eta">
          <p className="fine">Estimated arrival</p>
          <p className="metric">{tracking.eta.label}</p>
        </section>
      ) : null}

      {tracking.washHqBadge ? (
        <section className="card">
          <p className="fine">WashHQ</p>
          <p className="wash-badge">{tracking.washHqBadge}</p>
        </section>
      ) : null}

      <section className="panel">
        <h2>Order progress</h2>
        <ol className="progress live-progress">
          {tracking.timeline.map((step, index) => (
            <li key={step.id} className={step.state === "done" ? "done" : step.state === "now" ? "now" : ""}>
              <span className="dot" aria-hidden="true" />
              <span>
                {step.label}
                {index === current ? <span className="fine"> · now</span> : null}
              </span>
            </li>
          ))}
        </ol>
      </section>

      {tracking.proofOfDeliveryUrl ? (
        <section className="panel">
          <h2>Proof of delivery</h2>
          {/* Signed URLs expire quickly and come from storage hosts that are not in next/image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="pod-photo" src={tracking.proofOfDeliveryUrl} alt="Proof of delivery" />
        </section>
      ) : null}

      <section className="card">
        <p className="fine">Miles and CO₂</p>
        <p className="metric">{tracking.sustainability.status === "ready" ? tracking.sustainability.label : "Coming soon"}</p>
        <p className="muted">
          {tracking.sustainability.status === "ready"
            ? "Measured from this order's real WashHQ route telemetry."
            : "We only publish miles and CO₂ after real WashHQ distance telemetry is in. No estimates."}
        </p>
      </section>

      {tracking.delivered && tracking.canRate && !saved ? (
        <section className="panel">
          <h2>How did we do?</h2>
          <p className="muted">Rate the driver, add an optional tip, or ask for help. Tips go 100% to the driver.</p>
          <button className="btn btn-primary" type="button" onClick={() => setDrawerOpen(true)}>
            Rate and tip
          </button>
        </section>
      ) : null}

      {submitMessage ? <p className={saved ? "ok" : "error"}>{submitMessage}</p> : null}

      <footer className="track-support panel">
        <h2>Need help?</h2>
        <p className="muted">{tracking.support.guarantee}. Call or email with this order.</p>
        <div className="btn-row">
          <a className="btn btn-primary" href={tracking.support.telUrl}>
            Call {SUPPORT_PHONE}
          </a>
          <a className="btn btn-secondary" href={tracking.support.mailUrl}>
            Email {SUPPORT_EMAIL}
          </a>
          <button
            className="btn btn-accent"
            type="button"
            onClick={() => {
              setSupportRequested(true);
              setDrawerOpen(true);
            }}
          >
            Request a rewash or refund
          </button>
        </div>
        <p className="fine">{SUPPORT_HOURS}</p>
      </footer>

      {drawerOpen ? (
        <div className="drawer-backdrop" role="presentation" onClick={() => setDrawerOpen(false)}>
          <div className="drawer" role="dialog" aria-labelledby="rate-title" onClick={(event) => event.stopPropagation()}>
            <h2 id="rate-title">Rate this delivery</h2>
            <div className="star-row" role="radiogroup" aria-label="Driver rating">
              {[1, 2, 3, 4, 5].map((value) => (
                <button
                  key={value}
                  type="button"
                  className={value <= rating ? "star on" : "star"}
                  aria-label={`${value} star${value === 1 ? "" : "s"}`}
                  onClick={() => setRating(value)}
                >
                  ★
                </button>
              ))}
            </div>
            <p className="fine">Optional tip · 100% goes to the driver</p>
            <div className="tip-row">
              {TIP_PRESETS_CENTS.map((cents) => (
                <button key={cents} type="button" className={tipCents === cents ? "btn btn-primary" : "btn btn-secondary"} onClick={() => setTipCents(cents)}>
                  {money(cents)}
                </button>
              ))}
            </div>
            <label className="field">
              Comment
              <textarea value={comment} onChange={(event) => setComment(event.target.value)} maxLength={500} />
            </label>
            <label className="check-row">
              <input type="checkbox" checked={supportRequested} onChange={(event) => setSupportRequested(event.target.checked)} />
              Ask support for the {tracking.support.careWindowHours}-hour rewash or refund
            </label>
            <div className="btn-row">
              <button className="btn btn-primary" type="button" onClick={() => void onSubmit()}>
                Submit
              </button>
              <button className="btn btn-secondary" type="button" onClick={() => setDrawerOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function trackingHeadline(model: TrackingViewModel): string {
  return model.statusLabel;
}
