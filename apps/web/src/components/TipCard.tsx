"use client";

import { useEffect, useRef, useState } from "react";
import type { Stripe, StripeElements } from "@stripe/stripe-js";
import { loadStripe } from "@stripe/stripe-js/pure";
import { LINK_TIP_PRESETS_CENTS, linkTipMessage, parseTipDollars, type LinkTip } from "@rapidual/tracking-link";
import { SUPPORT_PHONE, SUPPORT_TEL } from "@/lib/company";
import { checkLinkTip, payLinkTip, stripeKey, type TipSaid } from "@/lib/linkTip";

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const day = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

type Step = { at: "pick" } | { at: "paying"; says: string } | { at: "paid"; tip: LinkTip } | { at: "lost"; tipId?: string } | { at: "over"; message: string };

/**
 * A tip for the driver, on whoever has the link. The card goes into Stripe's own form, so its number never touches this page or our
 * server. It only says paid when Stripe has.
 */
export function TipCard({ token, tip, driver }: { token: string; tip: LinkTip; driver: string | null }) {
  const key = stripeKey(), who = driver ?? "your driver";
  const [step, setStep] = useState<Step>({ at: "pick" });
  const [cents, setCents] = useState<number | null>(null);
  const [other, setOther] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const box = useRef<HTMLDivElement>(null), stripe = useRef<Stripe | null>(null), elements = useRef<StripeElements | null>(null), pressed = useRef(false), looked = useRef(false);

  // Stripe's code loads when someone picks an amount, and not before.
  useEffect(() => {
    if (cents === null || !key || step.at !== "pick") return;
    if (elements.current) { elements.current.update({ amount: cents }); return; }
    let gone = false;
    void (async () => {
      try {
        stripe.current ??= await loadStripe(key);
        if (gone || !stripe.current || !box.current) return;
        const made = stripe.current.elements({ mode: "payment", amount: cents, currency: "usd", paymentMethodTypes: ["card"], appearance: { variables: { colorPrimary: "#1b365d", colorText: "#101828", colorDanger: "#b3261e", borderRadius: "12px", fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' } } });
        const form = made.create("payment");
        form.on("ready", () => setReady(true));
        form.on("change", () => setProblem(null));
        form.on("loaderror", () => { elements.current = null; setProblem("The card form didn't load. Check your connection and reload the page."); });
        form.mount(box.current);
        elements.current = made;
      } catch {
        if (!gone) setProblem("The card form didn't load. Check your connection and reload the page.");
      }
    })();
    return () => { gone = true; };
  }, [cents, key, step.at]);

  const settle = async (said: TipSaid | null): Promise<void> => {
    if (!said) { setStep({ at: "lost" }); return; }
    if (said.kind === "paid") { setStep({ at: "paid", tip: said.tip }); return; }
    if (said.kind === "bank") {
      setStep({ at: "paying", says: "Waiting for your bank…" });
      stripe.current ??= key ? await loadStripe(key) : null;
      // Whatever it says here, the server asks Stripe itself.
      await stripe.current?.handleNextAction({ clientSecret: said.clientSecret }).catch(() => null);
      setStep({ at: "paying", says: "Checking with your bank…" });
      const after = await checkLinkTip(token, said.tipId);
      if (after?.kind === "bank") { setStep({ at: "lost", tipId: said.tipId }); return; }
      return settle(after);
    }
    if (said.kind === "no") {
      if (said.done) { setStep({ at: "over", message: said.message }); return; }
      // Their card stays in the form, to fix or change.
      setProblem(said.message); setStep({ at: "pick" });
      return;
    }
    setStep({ at: "lost", tipId: said.tipId });
  };
  const look = async (tipId: string) => { setStep({ at: "paying", says: "Checking on your tip…" }); await settle(await checkLinkTip(token, tipId)); };

  // They closed the page partway. This link's own tip says which one it is.
  useEffect(() => {
    if (tip.state !== "busy" || !tip.tipId || looked.current || pressed.current) return;
    looked.current = true;
    void look(tip.tipId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tip.state, tip.tipId]);

  const pay = async () => {
    if (pressed.current || cents === null || !stripe.current || !elements.current) return;
    pressed.current = true;
    setProblem(null);
    try {
      const filled = await elements.current.submit();
      if (filled.error) { setProblem(filled.error.message ?? "Check the card and try again."); return; }
      setStep({ at: "paying", says: `Sending ${money(cents)} to ${who}…` });
      const made = await stripe.current.createConfirmationToken({ elements: elements.current });
      if (made.error) { setProblem(made.error.message ?? linkTipMessage("declined")); setStep({ at: "pick" }); return; }
      await settle(await payLinkTip({ token, amountCents: cents, confirmationToken: made.confirmationToken.id, attemptId: crypto.randomUUID() }));
    } catch {
      setStep({ at: "lost" });
    } finally {
      pressed.current = false;
    }
  };

  const shown = step.at === "paid" ? step.tip : tip.state === "paid" ? tip : null;
  if (shown) {
    return (
      <section className="panel tip-done" aria-live="polite">
        <h2>{shown.amountCents ? `You tipped ${money(shown.amountCents)}` : "This delivery has its tip"}</h2>
        <p className="muted">{shown.amountCents ? `Thank you. All of it goes to ${who}.` : "Somebody already tipped the driver. Thank you."}</p>
        {shown.amountCents && shown.paidAt ? (
          <dl className="receipt">
            <div><dt>Paid</dt><dd>{day(shown.paidAt)}</dd></div>
            {shown.ref ? <div><dt>Receipt</dt><dd>{shown.ref}</dd></div> : null}
          </dl>
        ) : null}
      </section>
    );
  }
  if (step.at === "over") return <section className="panel" aria-live="polite"><h2>Tip your driver</h2><p className="muted">{step.message}</p></section>;
  if (step.at === "lost") {
    return (
      <section className="panel" aria-live="polite">
        <h2>We&apos;re still checking</h2>
        <p className="muted">We haven&apos;t heard back about your tip. Don&apos;t pay again yet. If it went through, this page will say so.</p>
        <div className="btn-row">
          <button className="btn btn-primary" type="button" onClick={() => { if (step.tipId) void look(step.tipId); else window.location.reload(); }}>Check again</button>
          <a className="btn btn-secondary" href={SUPPORT_TEL}>Call {SUPPORT_PHONE}</a>
        </div>
      </section>
    );
  }
  const paying = step.at === "paying";
  if (!paying && tip.state === "busy") return <section className="panel"><h2>Tip your driver</h2><p className="muted">A tip for this delivery is being paid right now.</p></section>;
  if (!paying && (tip.state !== "open" || !key)) return null;

  const typed = other === null ? null : parseTipDollars(other);
  return (
    <section className="panel" aria-busy={paying}>
      <h2>Tip {who}</h2>
      <p className="muted">All of it goes to the driver.</p>
      <div className={paying ? "tip-form paying" : "tip-form"} inert={paying}>
        <div className="tip-row" role="group" aria-label="Tip amount">
          {LINK_TIP_PRESETS_CENTS.map((c) => (
            <button key={c} type="button" aria-pressed={other === null && cents === c} className={other === null && cents === c ? "btn btn-primary" : "btn btn-secondary"} onClick={() => { setOther(null); setCents(c); setProblem(null); }}>{money(c)}</button>
          ))}
          <button type="button" aria-pressed={other !== null} className={other !== null ? "btn btn-primary" : "btn btn-secondary"} onClick={() => { setOther(""); setProblem(null); }}>Other</button>
        </div>
        {other !== null ? (
          <label className="field tip-other">
            Amount
            <input inputMode="decimal" autoFocus placeholder="$10" value={other} aria-describedby="tip-limits" onChange={(e) => { setOther(e.target.value); const c = parseTipDollars(e.target.value); if (c !== null) setCents(c); }} />
            <span id="tip-limits" className="fine">$1 to $100</span>
          </label>
        ) : null}
        {/* Stripe draws the card form in here. It stays put while the amount changes. */}
        <div ref={box} className={cents === null ? "card-form empty" : "card-form"} />
        {cents !== null && !ready && !problem ? <p className="fine">Loading the card form…</p> : null}
      </div>
      <p className="error" role="alert">{problem}</p>
      {cents !== null ? (
        <button className="btn btn-primary tip-pay" type="button" disabled={paying || !ready || (other !== null && typed === null)} onClick={() => void pay()}>
          {paying ? step.says : `Tip ${money(cents)}`}
        </button>
      ) : null}
      {key?.startsWith("pk_test_") ? <p className="fine">Test mode. No real card is charged.</p> : null}
    </section>
  );
}
