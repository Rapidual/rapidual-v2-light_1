export type AlertDestination = "sentry" | "email" | "none";

export interface AlertIncident {
  source: string;
  message: string;
  fingerprint: string;
}

export type AlertPlan =
  | { action: "skip"; reason: "none" | "deduped" }
  | { action: "request"; destination: "sentry" | "email"; url: string; body: string }
  | { action: "misconfigured"; message: string };

const WINDOW_MS = 60 * 60 * 1000;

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
  incident: AlertIncident;
  lastSentAtMs?: number | null;
  nowMs?: number;
}): AlertPlan {
  if (alertWithinWindow(input.lastSentAtMs ?? null, input.nowMs ?? Date.now())) {
    return { action: "skip", reason: "deduped" };
  }
  if (input.destination === "none") return { action: "skip", reason: "none" };
  if (input.destination === "sentry") {
    const url = sentryEnvelopeUrl(input.sentryDsn ?? "");
    if (!url) return { action: "misconfigured", message: "SENTRY_DSN is not configured" };
    return {
      action: "request",
      destination: "sentry",
      url,
      body: sentryEnvelope(input.incident),
    };
  }
  const webhook = (input.emailWebhook ?? "").trim();
  if (!webhook) return { action: "misconfigured", message: "ALERT_EMAIL_WEBHOOK_URL is not configured" };
  return {
    action: "request",
    destination: "email",
    url: webhook,
    body: JSON.stringify({
      source: input.incident.source,
      message: input.incident.message,
      fingerprint: input.incident.fingerprint,
    }),
  };
}

export function sentryEnvelopeUrl(dsn: string): string | null {
  const match = dsn.trim().match(/^(https?):\/\/([^@]+)@([^/]+)\/(\d+)$/);
  if (!match) return null;
  const [, protocol, , host, project] = match;
  return `${protocol}://${host}/api/${project}/envelope/`;
}

function sentryEnvelope(incident: AlertIncident): string {
  const eventId = incident.fingerprint.slice(0, 32);
  const header = JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() });
  const item = JSON.stringify({ type: "event" });
  const payload = JSON.stringify({
    event_id: eventId,
    message: incident.message.slice(0, 500),
    tags: { source: incident.source, fingerprint: incident.fingerprint },
    level: "error",
  });
  return `${header}\n${item}\n${payload}`;
}
