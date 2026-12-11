export type AlertDestination = "sentry" | "email" | "none";

export interface AlertIncident {
  source: string;
  message: string;
  fingerprint: string;
}

export type AlertPlan =
  | { action: "skip"; reason: "none" | "deduped" }
  | { action: "request"; destination: "sentry" | "email"; url: string; body: string; headers: Record<string, string> }
  | { action: "misconfigured"; message: string };

const WINDOW_MS = 60 * 60 * 1000;
export const ALERT_SIGNATURE_WINDOW_MS = 5 * 60 * 1000;
export const ALERT_FETCH_TIMEOUT_MS = 5_000;

export function unconfiguredAlertResult(): {
  ok: true;
  destination: "none";
  configured: false;
  message: "no destination is configured";
  sent: 0;
} {
  return {
    ok: true,
    destination: "none",
    configured: false,
    message: "no destination is configured",
    sent: 0,
  };
}

export function readAlertDestination(env: Record<string, string | undefined>): AlertDestination {
  const raw = (env.ALERT_DESTINATION ?? "").trim().toLowerCase();
  if (raw === "sentry" || raw === "email") return raw;
  return "none";
}

export async function alertFingerprint(source: string, message: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${source}\n${message.slice(0, 500)}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function alertWithinWindow(sentAtMs: number | null, nowMs: number, windowMs = WINDOW_MS): boolean {
  if (sentAtMs == null || !Number.isFinite(sentAtMs) || !Number.isFinite(nowMs)) return false;
  return nowMs - sentAtMs < windowMs;
}

/** Config only. none and an unset destination do not build an external request. */
export function planAlert(input: {
  destination: AlertDestination;
  sentryDsn?: string;
  emailWebhook?: string;
  emailWebhookToken?: string;
  incident: AlertIncident;
  lastSentAtMs?: number | null;
  nowMs?: number;
}): AlertPlan {
  const incident = {
    ...input.incident,
    message: redactAlertText(input.incident.message),
    source: redactAlertText(input.incident.source),
  };
  if (alertWithinWindow(input.lastSentAtMs ?? null, input.nowMs ?? Date.now())) {
    return { action: "skip", reason: "deduped" };
  }
  if (input.destination === "none") return { action: "skip", reason: "none" };
  if (input.destination === "sentry") {
    const dsn = (input.sentryDsn ?? "").trim();
    const url = sentryEnvelopeUrl(dsn);
    if (!url) return { action: "misconfigured", message: "SENTRY_DSN is not configured" };
    return {
      action: "request",
      destination: "sentry",
      url,
      body: sentryEnvelope(incident, dsn),
      headers: { "Content-Type": "application/x-sentry-envelope" },
    };
  }
  const webhook = (input.emailWebhook ?? "").trim();
  const token = (input.emailWebhookToken ?? "").trim();
  if (!webhook) return { action: "misconfigured", message: "ALERT_EMAIL_WEBHOOK_URL is not configured" };
  if (!token) return { action: "misconfigured", message: "ALERT_EMAIL_WEBHOOK_TOKEN is not configured" };
  return {
    action: "request",
    destination: "email",
    url: webhook,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      source: incident.source,
      message: incident.message,
      fingerprint: incident.fingerprint,
    }),
  };
}

export function sentryEnvelopeUrl(dsn: string): string | null {
  const match = dsn.trim().match(/^(https?):\/\/([^@]+)@([^/]+)\/(\d+)$/);
  if (!match) return null;
  const [, protocol, , host, project] = match;
  return `${protocol}://${host}/api/${project}/envelope/`;
}

function sentryEnvelope(incident: AlertIncident, dsn: string): string {
  const eventId = incident.fingerprint.replace(/[^a-f0-9]/gi, "").padEnd(32, "0").slice(0, 32);
  const header = JSON.stringify({ event_id: eventId, dsn, sent_at: new Date().toISOString() });
  const item = JSON.stringify({ type: "event" });
  const payload = JSON.stringify({
    event_id: eventId,
    message: incident.message.slice(0, 500),
    tags: { source: incident.source, fingerprint: incident.fingerprint },
    level: "error",
  });
  return `${header}\n${item}\n${payload}`;
}

export async function alertRequestSignature(secret: string, timestamp: string, nonce: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${nonce}.${body}`));
  return [...new Uint8Array(signed)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function alertTimestampFresh(timestamp: string, nowMs: number, windowMs = ALERT_SIGNATURE_WINDOW_MS): boolean {
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  const at = seconds > 10_000_000_000 ? seconds : seconds * 1000;
  return Math.abs(nowMs - at) <= windowMs;
}

export function alertSendFailure(error: unknown): "timeout" | "send_failed" {
  if (!error || typeof error !== "object") return "send_failed";
  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  if (/timeout|aborted/i.test(message)) return "timeout";
  return "send_failed";
}

function cardLuhnOk(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function redactCards(value: string): string {
  const grouped = value.replace(/\b(?:\d{4}[ -]){3}\d{4}\b/g, (match) => {
    return cardLuhnOk(match.replace(/\D/g, "")) ? "[card]" : match;
  });
  return grouped.replace(/\b\d{13,19}\b/g, (match) => cardLuhnOk(match) ? "[card]" : match);
}

/** Applied again at send time. Stored rows are not trusted to be clean. Mirrors private.redact_text. */
export function redactAlertText(value: string): string {
  const cards = redactCards(
    value
      .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [token]")
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[jwt]")
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
      .replace(/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+\b/gi, "[key]")
      .replace(/\bwhsec_[A-Za-z0-9]+\b/gi, "[key]")
      .replace(/\b(?:seti|pi)_[A-Za-z0-9]+_secret_[A-Za-z0-9]+\b/gi, "[secret]"),
  );
  return cards
    .replace(/\+[1-9](?:\d|[\s.-]){7,30}\d/g, (match) => {
      const digits = match.replace(/\D/g, "");
      if (digits.length < 8 || digits.length > 15) return match;
      if (!/[\s.-]/.test(match)) return match;
      if (/\d{10}/.test(match.slice(1))) return match;
      return "[phone]";
    })
    .replace(/\+[1-9]\d{10,14}\b/g, "[phone]")
    .replace(/\(\d{3}\)[\s.-]*\d{3}[\s.-]\d{4}\b/g, "[phone]")
    .replace(/\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/g, "[phone]")
    // NANP: optional leading 1, then NXX NXX XXXX.
    // 10-digit epoch seconds stay below 2[0-9]... only until 2033 (epoch seconds
    // pass 2,000,000,000 in 2033 and would then match), so revisit before then.
    .replace(/\b1?[2-9]\d{2}[2-9]\d{6}\b/g, "[phone]");
}
