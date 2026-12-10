import { alertFingerprint, planAlert, readAlertDestination, type AlertIncident } from "../_shared/alerts.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { adminClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { pushBodySignature, secretsMatch } from "../_shared/pushPlan.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const raw = await req.text();
  try {
    const secret = await alertSecret();
    const signature = await pushBodySignature(secret ?? "", raw);
    if (!secretsMatch(req.headers.get("x-alert-signature"), secret ? signature : null)) {
      return json({ ok: false, message: "Forbidden" }, 403);
    }
    const incidents = readIncidents(raw);
    const destination = readAlertDestination(Deno.env.toObject());
    let sent = 0;
    for (const incident of incidents) {
      const fingerprint = incident.fingerprint || await alertFingerprint(incident.source, incident.message);
      const lastSentAtMs = await lastSent(fingerprint);
      const plan = planAlert({
        destination,
        sentryDsn: Deno.env.get("SENTRY_DSN") ?? "",
        emailWebhook: Deno.env.get("ALERT_EMAIL_WEBHOOK_URL") ?? "",
        incident: { ...incident, fingerprint },
        lastSentAtMs,
      });
      if (plan.action === "skip") continue;
      if (plan.action === "misconfigured") {
        await recordBackendError("alert-sender", plan.message, { fingerprint });
        continue;
      }
      const response = await fetch(plan.url, {
        method: "POST",
        headers: { "Content-Type": plan.destination === "sentry" ? "application/x-sentry-envelope" : "application/json" },
        body: plan.body,
      });
      if (!response.ok) {
        await recordBackendError("alert-sender", `alert destination returned ${response.status}`, { fingerprint, destination: plan.destination });
        continue;
      }
      const recorded = await adminClient.rpc("record_alert_sent", { p_fingerprint: fingerprint, p_destination: plan.destination });
      if (recorded.error) {
        await recordBackendError("alert-sender", recorded.error.message, { fingerprint, destination: plan.destination });
        continue;
      }
      sent += 1;
    }
    return json({ ok: true, sent, destination });
  } catch (error) {
    const message = error instanceof Error ? error.message : "alert send failed";
    try {
      await recordBackendError("alert-sender", message, {});
    } catch (writeError) {
      console.error("record_backend_error", "alert-sender", writeError);
      throw writeError;
    }
    return json({ ok: false, message }, 500);
  }
});

async function alertSecret(): Promise<string | null> {
  const { data, error } = await adminClient.rpc("push_dispatch_secret");
  if (error || typeof data !== "string" || data.length === 0) return null;
  return data;
}

function readIncidents(raw: string): AlertIncident[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "null");
  } catch {
    return [];
  }
  const rows = parsed && typeof parsed === "object" && Array.isArray((parsed as { errors?: unknown }).errors)
    ? (parsed as { errors: unknown[] }).errors
    : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const source = (row as { source?: unknown }).source;
    const message = (row as { message?: unknown }).message;
    const fingerprint = (row as { fingerprint?: unknown }).fingerprint;
    if (typeof source !== "string" || typeof message !== "string") return [];
    return [{ source, message, fingerprint: typeof fingerprint === "string" ? fingerprint : "" }];
  });
}

async function lastSent(fingerprint: string): Promise<number | null> {
  const { data, error } = await adminClient.rpc("alert_last_sent", { p_fingerprint: fingerprint });
  if (error || typeof data !== "string" || data.length === 0) return null;
  const parsed = Date.parse(data);
  return Number.isFinite(parsed) ? parsed : null;
}
