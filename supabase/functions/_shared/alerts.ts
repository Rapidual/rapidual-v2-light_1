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

/** What the chosen destination still needs. Empty means it can send. */
export function missingAlertSettings(env: Record<string, string | undefined>): string[] {
  const destination = readAlertDestination(env), set = (name: string) => (env[name] ?? "").trim() !== "";
  if (destination === "sentry") return set("SENTRY_DSN") ? [] : ["SENTRY_DSN"];
  // Nobody has chosen, or email was. Either way, these two are all that's left.
  if (destination === "email" || !set("ALERT_DESTINATION")) return ["ALERT_EMAIL_WEBHOOK_URL", "ALERT_EMAIL_WEBHOOK_TOKEN"].filter((name) => !set(name));
  return [];
}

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
  // Both email secrets are there and nobody said otherwise. A written "none" still means none.
  if (raw === "" && env.ALERT_EMAIL_WEBHOOK_URL?.trim() && env.ALERT_EMAIL_WEBHOOK_TOKEN?.trim()) return "email";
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

// Same set in SQL private.redact_card_runs. ASCII whitespace, JS WhiteSpace,
// ASCII dot and hyphen, and the unicode dashes U+2010–U+2015 and U+2212.
const SEP_CLASS = " \\t\\n\\r\\f\\v\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff.\\-\\u2010-\\u2015\\u2212";
const SEP_RE = new RegExp(`[${SEP_CLASS}]`);
const CHAIN_RE = new RegExp(`\\d+(?:[${SEP_CLASS}]+\\d+)*`, "g");
const PHONE_RE = new RegExp(`\\+[1-9](?:\\d|[${SEP_CLASS}])+`, "g");

function isSeparator(ch: string): boolean {
  return SEP_RE.test(ch);
}

function isWhitespaceSeparator(ch: string): boolean {
  if (ch === "." || ch === "-" || ch === "\u2212") return false;
  if (ch >= "\u2010" && ch <= "\u2015") return false;
  return isSeparator(ch);
}

function isWordChar(ch: string): boolean {
  return /[0-9A-Za-z_]/.test(ch);
}

function cardIin(digits: string): boolean {
  if (digits.startsWith("4")) return true;
  const two = Number(digits.slice(0, 2));
  if (two >= 51 && two <= 55) return true;
  if (two === 34 || two === 37 || two === 65) return true;
  if (digits.startsWith("6011")) return true;
  if (two === 30 || two === 35 || two === 36 || two === 38 || two === 39) return true;
  const four = Number(digits.slice(0, 4));
  return four >= 2221 && four <= 2720;
}

function joinGroups(groups: string[], seps: string[]): string {
  let out = "";
  for (let i = 0; i < groups.length; i += 1) {
    out += groups[i];
    if (i < seps.length) out += seps[i];
  }
  return out;
}

// Longest run of whole groups with 13-19 digits that passes Luhn. A window
// joined by a dot or a dash also needs a card IIN. Neighbouring groups stay.
function redactChain(chain: string): string {
  const groups = chain.split(new RegExp(`[${SEP_CLASS}]+`));
  const seps = chain.match(new RegExp(`[${SEP_CLASS}]+`, "g")) ?? [];
  const n = groups.length;
  let bestA = -1;
  let bestB = -1;
  let bestLen = 0;
  for (let a = 0; a < n; a += 1) {
    let digits = "";
    let nonSpace = false;
    for (let b = a; b < n; b += 1) {
      if (b > a) {
        for (const ch of seps[b - 1]) {
          if (!isWhitespaceSeparator(ch)) nonSpace = true;
        }
      }
      digits += groups[b];
      if (digits.length > 19) break;
      if (
        digits.length >= 13
        && digits.length > bestLen
        && cardLuhnOk(digits)
        && (!nonSpace || cardIin(digits))
      ) {
        bestLen = digits.length;
        bestA = a;
        bestB = b;
      }
    }
  }
  if (bestA < 0) return chain;
  const leftGroups = groups.slice(0, bestA);
  const leftSeps = seps.slice(0, Math.max(0, bestA - 1));
  const rightGroups = groups.slice(bestB + 1);
  const rightSeps = seps.slice(bestB + 1);
  const left = leftGroups.reduce((sum, group) => sum + group.length, 0) >= 13
    ? redactChain(joinGroups(leftGroups, leftSeps))
    : joinGroups(leftGroups, leftSeps);
  const right = rightGroups.reduce((sum, group) => sum + group.length, 0) >= 13
    ? redactChain(joinGroups(rightGroups, rightSeps))
    : joinGroups(rightGroups, rightSeps);
  let out = "";
  if (left) out += left + (bestA > 0 ? seps[bestA - 1] : "");
  out += "[card]";
  if (right) out += (bestB < n - 1 ? seps[bestB] : "") + right;
  return out;
}

function redactCards(value: string): string {
  return value.replace(CHAIN_RE, (chain, offset) => {
    const prev = offset > 0 ? value[offset - 1] : "";
    const next = offset + chain.length < value.length ? value[offset + chain.length] : "";
    if (isWordChar(prev) || isWordChar(next) || prev === "+") return chain;
    return redactChain(chain);
  });
}

// Leading E.164 prefix: groups of 1-9 digits, at least 8 and at most 15.
function internationalPhonePrefix(text: string): string | null {
  if (!text.startsWith("+") || !SEP_RE.test(text) || !/^\+[1-9]/.test(text)) return null;
  const body = text.slice(1);
  let i = 0;
  let digits = 0;
  let end = 0;
  let sawSep = false;
  while (i < body.length) {
    if (!/\d/.test(body[i])) break;
    const groupStart = i;
    while (i < body.length && /\d/.test(body[i])) i += 1;
    const groupLen = i - groupStart;
    if (groupLen < 1 || groupLen > 9 || digits + groupLen > 15) break;
    digits += groupLen;
    end = i + 1;
    if (i >= body.length) break;
    if (!isSeparator(body[i])) break;
    while (i < body.length && isSeparator(body[i])) i += 1;
    sawSep = true;
    if (i >= body.length || !/\d/.test(body[i])) break;
  }
  if (digits < 8 || !sawSep) return null;
  return text.slice(0, end);
}

function redactSpacedPhones(value: string): string {
  return value.replace(PHONE_RE, (match) => {
    const prefix = internationalPhonePrefix(match);
    if (!prefix) return match;
    return `[phone]${match.slice(prefix.length)}`;
  });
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
  return redactSpacedPhones(cards)
    .replace(/\+[1-9]\d{10,14}\b/g, "[phone]")
    .replace(new RegExp(`\\(\\d{3}\\)[${SEP_CLASS}]*\\d{3}[${SEP_CLASS}]\\d{4}\\b`, "g"), "[phone]")
    .replace(new RegExp(`\\b\\d{3}[${SEP_CLASS}]\\d{3}[${SEP_CLASS}]\\d{4}\\b`, "g"), "[phone]")
    // NANP: optional leading 1, then NXX NXX XXXX.
    // 10-digit epoch seconds stay below 2[0-9]... only until 2033 (epoch seconds
    // pass 2,000,000,000 in 2033 and would then match), so revisit before then.
    .replace(/\b1?[2-9]\d{2}[2-9]\d{6}\b/g, "[phone]");
}
