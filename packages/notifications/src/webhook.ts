import { decodeBase64, encodeBase64, hmacSha1, hmacSha256, timingSafeEqual } from "./crypto.ts";

export type DeliveryEventType = "delivered" | "failed" | "bounced" | "unsubscribed" | "complained" | "queued" | "sent";

export interface NormalizedReceipt {
  provider: "twilio" | "resend";
  providerMessageId: string;
  eventType: DeliveryEventType;
  errorCode: string | null;
  deactivateSms: boolean;
  deactivateEmail: boolean;
}

const TWILIO_STATUS: Record<string, DeliveryEventType> = {
  delivered: "delivered",
  sent: "sent",
  queued: "queued",
  undelivered: "failed",
  failed: "failed",
};

export async function verifyTwilioSignature(input: {
  url: string;
  params: Record<string, string>;
  signature: string | null;
  authToken: string | null;
}): Promise<boolean> {
  if (!input.signature || !input.authToken) return false;
  const keys = Object.keys(input.params).sort();
  let payload = input.url;
  for (const key of keys) payload += key + input.params[key];
  const mac = await hmacSha1(input.authToken, payload);
  const expected = encodeBase64(mac);
  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(input.signature);
  return timingSafeEqual(a, b);
}

function resendSecretBytes(secret: string): Uint8Array | null {
  const trimmed = secret.trim();
  const raw = trimmed.startsWith("whsec_") ? trimmed.slice("whsec_".length) : trimmed;
  return decodeBase64(raw) ?? new TextEncoder().encode(raw);
}

export async function verifyResendSignature(input: {
  body: string;
  svixId: string | null;
  svixTimestamp: string | null;
  svixSignature: string | null;
  secret: string | null;
  now: Date;
  maxAgeSeconds?: number;
}): Promise<boolean> {
  if (!input.secret || !input.svixId || !input.svixTimestamp || !input.svixSignature) return false;
  const ts = Number(input.svixTimestamp);
  if (!Number.isFinite(ts)) return false;
  const maxAge = input.maxAgeSeconds ?? 300;
  if (Math.abs(input.now.getTime() / 1000 - ts) > maxAge) return false;
  const secret = resendSecretBytes(input.secret);
  if (!secret) return false;
  const mac = await hmacSha256(secret, `${input.svixId}.${input.svixTimestamp}.${input.body}`);
  const expected = encodeBase64(mac);
  const candidates = input.svixSignature.split(" ").map((part) => part.replace(/^v1,/, "").trim()).filter(Boolean);
  const expectedBytes = new TextEncoder().encode(expected);
  return candidates.some((candidate) => timingSafeEqual(expectedBytes, new TextEncoder().encode(candidate)));
}

export function parseTwilioReceipt(params: Record<string, string>): NormalizedReceipt | null {
  const sid = params.MessageSid || params.SmsSid;
  const status = (params.MessageStatus || params.SmsStatus || "").toLowerCase();
  if (!sid || !status) return null;
  const eventType = TWILIO_STATUS[status] ?? "failed";
  const errorCode = params.ErrorCode || null;
  const unsubscribed = errorCode === "21610" || status === "unsubscribed";
  return {
    provider: "twilio",
    providerMessageId: sid,
    eventType: unsubscribed ? "unsubscribed" : eventType,
    errorCode,
    deactivateSms: unsubscribed,
    deactivateEmail: false,
  };
}

export function parseResendReceipt(payload: unknown): NormalizedReceipt | null {
  if (!payload || typeof payload !== "object") return null;
  const row = payload as { type?: unknown; data?: { email_id?: unknown; id?: unknown } };
  const type = typeof row.type === "string" ? row.type : "";
  const id = typeof row.data?.email_id === "string" ? row.data.email_id : typeof row.data?.id === "string" ? row.data.id : "";
  if (!type || !id) return null;
  if (type === "email.delivered") {
    return { provider: "resend", providerMessageId: id, eventType: "delivered", errorCode: null, deactivateSms: false, deactivateEmail: false };
  }
  if (type === "email.bounced") {
    return { provider: "resend", providerMessageId: id, eventType: "bounced", errorCode: "bounced", deactivateSms: false, deactivateEmail: true };
  }
  if (type === "email.complained") {
    return { provider: "resend", providerMessageId: id, eventType: "complained", errorCode: "email.complained", deactivateSms: false, deactivateEmail: true };
  }
  if (type === "email.sent" || type === "email.delivery_delayed") {
    return { provider: "resend", providerMessageId: id, eventType: type === "email.sent" ? "sent" : "queued", errorCode: null, deactivateSms: false, deactivateEmail: false };
  }
  return { provider: "resend", providerMessageId: id, eventType: "failed", errorCode: type, deactivateSms: false, deactivateEmail: false };
}

export function formParams(body: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(body)) params[key] = value;
  return params;
}
