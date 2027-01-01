import {
  ALERT_FETCH_TIMEOUT_MS,
  alertFingerprint,
  alertRequestSignature,
  alertSendFailure,
  alertTimestampFresh,
  missingAlertSettings,
  planAlert,
  readAlertDestination,
  unconfiguredAlertResult,
  type AlertIncident,
} from "../_shared/alerts.ts";
import { secretsMatch } from "../_shared/pushPlan.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { adminClient } from "../_shared/clients.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

serve("send-backend-alert", async (req) => {
  const limited = await rateLimit(req, "send-backend-alert");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const raw = await req.text();
  try {
    const secret = Deno.env.get("ALERT_SIGNING_SECRET") ?? "";
    const timestamp = req.headers.get("x-alert-timestamp") ?? "";
    const nonce = req.headers.get("x-alert-nonce") ?? "";
    const signature = secret
      ? await alertRequestSignature(secret, timestamp, nonce, raw)
      : null;
    if (!secretsMatch(req.headers.get("x-alert-signature"), signature) || !alertTimestampFresh(timestamp, Date.now())) {
      return json({ ok: false, message: "Forbidden" }, 403);
    }
    const freshNonce = await claimNonce(nonce, timestamp);
    if (!freshNonce) return json({ ok: false, message: "Forbidden" }, 403);

    const env = Deno.env.toObject();
    const destination = readAlertDestination(env), missing = missingAlertSettings(env);
    if (destination === "none" || missing.length > 0) {
      // Off, not broken. One note a day says what's missing. If it can't be saved, that's no reason to fail.
      if (missing.length > 0) await adminClient.rpc("note_alerts_off", { p_missing: missing.join(", ") });
      await adminClient.rpc("record_alert_heartbeat", {
        p_destination: "none",
        p_detail: "no destination is configured",
      });
      return json(unconfiguredAlertResult());
    }

    const incidents = readIncidents(raw);
    let sent = 0;
    for (const incident of incidents) {
      const fingerprint = incident.fingerprint || await alertFingerprint(incident.source, incident.message);
      const claimed = await adminClient.rpc("claim_alert_send", { p_fingerprint: fingerprint });
      if (claimed.error) {
        await recordBackendError("alert-sender", claimed.error.message, { fingerprint });
        continue;
      }
      const nonce = typeof claimed.data === "string" ? claimed.data : "";
      if (!nonce) continue;
      const renewed = await adminClient.rpc("renew_alert_send_lease", {
        p_fingerprint: fingerprint,
        p_nonce: nonce,
      });
      if (renewed.error) {
        await recordBackendError("alert-sender", renewed.error.message, { fingerprint });
        continue;
      }
      if (renewed.data !== true) continue;
      const plan = planAlert({
        destination,
        sentryDsn: Deno.env.get("SENTRY_DSN") ?? "",
        emailWebhook: Deno.env.get("ALERT_EMAIL_WEBHOOK_URL") ?? "",
        emailWebhookToken: Deno.env.get("ALERT_EMAIL_WEBHOOK_TOKEN") ?? "",
        incident: { ...incident, fingerprint },
        nowMs: Date.now(),
      });
      if (plan.action === "skip") {
        await markClaim(fingerprint, "failed", nonce);
        continue;
      }
      if (plan.action === "misconfigured") {
        await markClaim(fingerprint, "failed", nonce);
        await noteFailure(plan.message, fingerprint);
        continue;
      }
      try {
        const response = await fetch(plan.url, {
          method: "POST",
          headers: plan.headers,
          body: plan.body,
          signal: AbortSignal.timeout(ALERT_FETCH_TIMEOUT_MS),
        });
        if (!response.ok) {
          throw new Error(`alert destination returned ${response.status}`);
        }
        if (await markClaim(fingerprint, "sent", nonce)) sent += 1;
      } catch (error) {
        await markClaim(fingerprint, "failed", nonce);
        const kind = alertSendFailure(error);
        const message = kind === "timeout"
          ? "alert destination timed out"
          : error instanceof Error ? error.message : "alert send failed";
        await noteFailure(message, fingerprint);
      }
    }
    return json({ ok: true, sent, destination, configured: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "alert send failed";
    try {
      await recordBackendError("alert-sender", message, { fingerprint: "alert-sender" });
    } catch (writeError) {
      console.error("record_backend_error", "alert-sender", writeError);
      throw writeError;
    }
    return json({ ok: false, message }, 500);
  }
});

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

async function claimNonce(nonce: string, timestamp: string): Promise<boolean> {
  const { data, error } = await adminClient.rpc("claim_alert_nonce", {
    p_nonce: nonce,
    p_timestamp: new Date(Number(timestamp) > 10_000_000_000 ? Number(timestamp) : Number(timestamp) * 1000).toISOString(),
  });
  return !error && data === true;
}

async function markClaim(fingerprint: string, status: "sent" | "failed", nonce: string): Promise<boolean> {
  const marked = await adminClient.rpc("mark_alert_claim", {
    p_fingerprint: fingerprint,
    p_status: status,
    p_nonce: nonce,
  });
  if (marked.error) throw new Error(marked.error.message);
  return marked.data === true;
}

async function noteFailure(message: string, fingerprint: string): Promise<void> {
  const noted = await adminClient.rpc("note_backend_alert_failure", {
    p_message: message,
    p_fingerprint: fingerprint,
  });
  if (noted.error) {
    await recordBackendError("alert-sender", noted.error.message, { fingerprint });
  }
}
