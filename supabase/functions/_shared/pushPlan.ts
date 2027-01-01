/**
 * Pure send-push decisions. The edge function applies them after it has read
 * tokens and the dedupe row. Kept free of Deno and Supabase so unit tests can import it.
 */
import { nextPushAt } from "../../../packages/shared/src/pushCopy.ts";

export interface ExpoTicket {
  status: string;
  detailsError: string | null;
}

export type DeliveryPlan =
  | { action: "deduped" }
  | { action: "no_devices" }
  | { action: "send"; insertInbox: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * A prior attempt wins over an empty token list, so a retry does not insert
 * another inbox row or call Expo again. With no attempt yet, zero tokens means
 * no inbox row and no send.
 */
export function deliveryPlan(input: {
  alreadyAttempted: boolean;
  tokenCount: number;
  inboxRecorded: boolean;
}): DeliveryPlan {
  if (input.alreadyAttempted) return { action: "deduped" };
  if (input.tokenCount <= 0) return { action: "no_devices" };
  return { action: "send", insertInbox: !input.inboxRecorded };
}

export type QuietHoursResult =
  | { deferred: false }
  | { deferred: true; inbox: boolean; notBefore: string };

/**
 * Quiet hours hold only the device push. The inbox row is written immediately.
 * charge-failed is not deferred.
 */
export async function settleQuietHours(input: {
  event: string;
  now: Date;
  inboxRecorded: boolean;
  writeInbox: () => Promise<void>;
  holdPush: (notBefore: string) => Promise<void>;
}): Promise<QuietHoursResult> {
  const due = nextPushAt(input.now, input.event);
  if (due.getTime() <= input.now.getTime() + 1000) return { deferred: false };
  if (!input.inboxRecorded) await input.writeInbox();
  const notBefore = due.toISOString();
  await input.holdPush(notBefore);
  return { deferred: true, inbox: true, notBefore };
}

/** Reads Expo's `{ data: Ticket[] }` body. A single ticket object is accepted too. */
export function readExpoTickets(payload: unknown): ExpoTicket[] {
  if (!isRecord(payload) || !("data" in payload)) return [];
  const data = payload.data;
  const list = Array.isArray(data) ? data : [data];
  const tickets: ExpoTicket[] = [];
  for (const item of list) {
    if (!isRecord(item) || typeof item.status !== "string") {
      tickets.push({ status: "invalid", detailsError: null });
      continue;
    }
    const details = isRecord(item.details) ? item.details : null;
    const detailsError = details && typeof details.error === "string" ? details.error : null;
    tickets.push({ status: item.status, detailsError });
  }
  return tickets;
}

/** Tokens whose matching ticket is DeviceNotRegistered. Extra tokens without a ticket are kept. */
export function tokensToPrune(tokens: readonly string[], tickets: readonly ExpoTicket[]): string[] {
  const doomed: string[] = [];
  const count = Math.min(tokens.length, tickets.length);
  for (let i = 0; i < count; i += 1) {
    const ticket = tickets[i];
    const token = tokens[i];
    if (!ticket || !token) continue;
    if (ticket.status === "error" && ticket.detailsError === "DeviceNotRegistered") doomed.push(token);
  }
  return doomed;
}

/** HMAC-SHA256 hex of the raw body. The Vault secret never goes into the queued request. */
export async function pushBodySignature(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(signed)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Constant-time secret compare. Null, empty, and different byte lengths are false. */
export function secretsMatch(provided: string | null, expected: string | null | undefined): boolean {
  if (!expected || !provided) return false;
  const actual = new TextEncoder().encode(provided);
  const wanted = new TextEncoder().encode(expected);
  if (actual.length !== wanted.length) return false;
  let mismatch = 0;
  for (let i = 0; i < actual.length; i += 1) mismatch |= actual[i]! ^ wanted[i]!;
  return mismatch === 0;
}

export function countDeliveredTickets(tickets: readonly ExpoTicket[]): number {
  let delivered = 0;
  for (const ticket of tickets) {
    if (ticket.status === "ok") delivered += 1;
  }
  return delivered;
}

/** True when Expo accepted the request but no APNs/FCM key is configured. */
export function credentialsMissing(tickets: readonly ExpoTicket[]): boolean {
  return tickets.length > 0 && tickets.every((ticket) => ticket.detailsError === "InvalidCredentials");
}

/** Keeps an in-app path. Rejects absolute and protocol-relative URLs. */
export function pushDataUrl(url: string | null | undefined): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed.includes("://") || trimmed.includes("\\") || trimmed.includes("..")) return null;
  return trimmed;
}

/**
 * A driver offer is worth sending only while it's open. Null means it isn't one.
 * Zero means it's already over.
 */
export function offerSecondsLeft(event: string, expiresAt: unknown, now: Date): number | null {
  if (event !== "driver.offer") return null;
  const at = typeof expiresAt === "string" ? Date.parse(expiresAt) : Number.NaN;
  if (Number.isNaN(at)) return 0;
  return Math.max(0, Math.ceil((at - now.getTime()) / 1000));
}

/** Expo message. `data.url` is the expo-router path the app opens on tap. */
export function expoPushMessages(
  tokens: readonly string[],
  title: string,
  body: string,
  url: string | null,
  /** Set for a driver offer. The phone drops the push after this many seconds instead of showing it late. */
  urgentSeconds: number | null = null,
  extras: { category: string | null; actions: Record<string, string>; urgent: boolean; ttl: number | null } | null = null,
): Record<string, unknown>[] {
  const actions = extras && Object.keys(extras.actions).length > 0 ? { actions: extras.actions } : null;
  const data = url ? { url, ...actions } : null;
  return tokens.map((to) => {
    const message: Record<string, unknown> = { to, title, body, sound: "default" };
    if (data) message.data = data;
    if (extras?.category) message.categoryId = extras.category;
    // "Your driver is here" an hour later is worse than nothing.
    if (extras?.ttl) message.ttl = extras.ttl;
    if (extras?.urgent) {
      message.priority = "high";
      message.interruptionLevel = "time-sensitive";
    }
    if (urgentSeconds !== null) {
      message.priority = "high";
      message.ttl = urgentSeconds;
      message.interruptionLevel = "time-sensitive";
    }
    return message;
  });
}
