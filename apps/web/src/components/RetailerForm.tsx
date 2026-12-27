"use client";

import { FormEvent, useState } from "react";
import { SUPPORT_EMAIL, SUPPORT_PHONE } from "@/lib/company";
import { inquiryMailto, validateInquiry, type InquiryErrors, type RetailerInquiry } from "@/lib/inquiry";

const EMPTY: RetailerInquiry = { storeName: "", contactName: "", email: "", phone: "", zip: "", message: "" };

export function RetailerForm() {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<InquiryErrors>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [fallback, setFallback] = useState<string | null>(null);

  function set<K extends keyof RetailerInquiry>(key: K, value: RetailerInquiry[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setDone(null);
    setFallback(null);
    const checked = validateInquiry(form);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const response = await fetch("/api/retailer-inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(checked.value),
      });
      const payload = (await response.json()) as { ok?: boolean; delivered?: boolean; message?: string };
      if (!response.ok || !payload.ok) {
        setFallback(inquiryMailto(checked.value, SUPPORT_EMAIL));
        setDone(payload.message ?? "We could not send that just now.");
        return;
      }
      if (payload.delivered) {
        setDone("Thanks. We received your note and will follow up.");
        setForm(EMPTY);
      } else {
        setFallback(inquiryMailto(checked.value, SUPPORT_EMAIL));
        setDone("The inquiry desk is not connected yet. Email or call us and we will pick it up from there.");
      }
    } catch {
      setFallback(inquiryMailto(checked.value, SUPPORT_EMAIL));
      setDone("The inquiry desk is not reachable from this page. Email or call us instead.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack" onSubmit={onSubmit} noValidate>
      <h2>Ask to join</h2>
      <p className="muted">Tell us about the store. We reply during support hours, {SUPPORT_PHONE}.</p>
      {(
        [
          ["storeName", "Store name", "text"],
          ["contactName", "Your name", "text"],
          ["email", "Email", "email"],
          ["phone", "Phone", "tel"],
          ["zip", "Store ZIP", "text"],
        ] as const
      ).map(([key, label, type]) => (
        <div className="field" key={key}>
          <label htmlFor={key}>{label}</label>
          <input id={key} name={key} type={type} value={form[key]} onChange={(event) => set(key, event.target.value)} />
          {errors[key] ? <span className="error">{errors[key]}</span> : null}
        </div>
      ))}
      <div className="field">
        <label htmlFor="message">Anything we should know?</label>
        <textarea id="message" name="message" value={form.message} onChange={(event) => set("message", event.target.value)} />
        {errors.message ? <span className="error">{errors.message}</span> : null}
      </div>
      <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Send inquiry"}</button>
      {done ? <p role="status">{done}</p> : null}
      {fallback ? (
        <p>
          <a className="btn btn-secondary" href={fallback}>Email {SUPPORT_EMAIL}</a>
        </p>
      ) : null}
    </form>
  );
}
