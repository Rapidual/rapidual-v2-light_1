import type { BackgroundCheckStatus } from "./documents.ts";

const CHECKR_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function secretsEqual(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  if (provided.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < provided.length; i++) mismatch |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}

export async function hmacSha256Hex(body: string, secret: string): Promise<string> {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, bytes.encode(body));
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Checkr signs the exact request bytes with HMAC-SHA256 and sends the hex digest. */
export async function signedByCheckr(body: string, signature: string | null, key: string): Promise<boolean> {
  if (!key || signature === null) return false;
  return secretsEqual(signature.toLowerCase(), await hmacSha256Hex(body, key));
}

export function checkrId(value: unknown): string | null {
  return typeof value === "string" && CHECKR_ID.test(value) ? value : null;
}

export interface CheckrWebhookEvent {
  id: string | null;
  type: string | null;
  objectKind: "report" | "invitation" | "candidate" | null;
  objectId: string | null;
  candidateId: string | null;
  reportId: string | null;
  status: string | null;
  result: string | null;
  createdAt: string | null;
}

export function parseCheckrEvent(body: string): CheckrWebhookEvent {
  const parsed = JSON.parse(body) as {
    id?: unknown;
    type?: unknown;
    created_at?: unknown;
    data?: { object?: Record<string, unknown> };
  };
  const object = parsed.data?.object ?? {};
  const kind = object.object;
  const objectKind = kind === "report" || kind === "invitation" || kind === "candidate" ? kind : null;
  const objectId = checkrId(object.id);
  return {
    id: typeof parsed.id === "string" ? parsed.id : null,
    type: typeof parsed.type === "string" ? parsed.type : null,
    objectKind,
    objectId,
    candidateId: checkrId(object.candidate_id) ?? (objectKind === "candidate" ? objectId : null),
    reportId: objectKind === "report" ? objectId : checkrId(object.report_id),
    status: typeof object.status === "string" ? object.status : null,
    result: typeof object.result === "string" ? object.result : null,
    createdAt: typeof parsed.created_at === "string" ? parsed.created_at : typeof object.created_at === "string" ? object.created_at : null,
  };
}

export function statusFromCheckrEvent(event: CheckrWebhookEvent): BackgroundCheckStatus | null {
  if (event.objectKind === "invitation") {
    if (event.status === "completed") return "pending";
    if (event.status === "pending") return "invited";
    if (event.status === "expired" || event.status === "canceled") return "canceled";
    return "invited";
  }
  if (event.objectKind !== "report") return null;
  if (event.status === "pending" || event.status === "suspended") return event.status;
  if (event.status === "canceled") return "canceled";
  if (event.status !== "complete" && event.status !== "completed") return "pending";
  if (event.result === "clear") return "clear";
  if (event.result === "consider") return "review";
  return "review";
}

export interface StoredBackgroundCheck {
  driverId: string;
  checkrCandidateId: string | null;
  checkrReportId: string | null;
  status: BackgroundCheckStatus;
  lastEventId: string | null;
  updatedAt: string;
}

export interface CheckrApplyResult {
  applied: boolean;
  reason: "updated" | "duplicate" | "stale" | "ignored" | "unknown_candidate";
  next: StoredBackgroundCheck | null;
}

/**
 * Idempotent Checkr update. The same event id is a no-op. An older event
 * cannot replace a newer stored status.
 */
export function applyCheckrEvent(
  current: StoredBackgroundCheck | null,
  event: CheckrWebhookEvent,
  receivedAt: string,
): CheckrApplyResult {
  const status = statusFromCheckrEvent(event);
  if (!status || !event.candidateId) return { applied: false, reason: "ignored", next: current };
  if (!current) return { applied: false, reason: "unknown_candidate", next: null };
  if (current.checkrCandidateId && current.checkrCandidateId !== event.candidateId) {
    return { applied: false, reason: "unknown_candidate", next: current };
  }
  if (event.id && current.lastEventId === event.id) {
    return { applied: false, reason: "duplicate", next: current };
  }
  if (event.createdAt && current.updatedAt && event.createdAt < current.updatedAt && current.lastEventId) {
    return { applied: false, reason: "stale", next: current };
  }
  return {
    applied: true,
    reason: "updated",
    next: {
      driverId: current.driverId,
      checkrCandidateId: event.candidateId,
      checkrReportId: event.reportId ?? current.checkrReportId,
      status,
      lastEventId: event.id,
      updatedAt: receivedAt,
    },
  };
}
