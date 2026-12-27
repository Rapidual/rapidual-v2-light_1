import {
  CARE_WINDOW_HOURS,
  CLAIM_TYPES,
  FOUNDER_EMAIL,
  FOUNDER_PHONE,
  LOST_DAMAGED_CAP_CENTS,
  type ClaimStatus,
  type ClaimType,
} from "./policy.ts";

export interface PhotoEvidence {
  path: string;
  contentType: "image/jpeg" | "image/png";
  byteLength: number;
  capturedAt: string;
}

export interface ClaimOrderSnapshot {
  id: string;
  userId: string;
  stage: string;
  paid: boolean;
  amountCents: number | null;
  deliveredAt: string | null;
}

export interface ExistingClaim {
  type: ClaimType;
  status: ClaimStatus;
  amountCents: number | null;
}

export interface ClaimRequest {
  type: unknown;
  amountCents?: unknown;
  details?: unknown;
  photos?: unknown;
}

export type Eligibility =
  | {
      ok: true;
      type: ClaimType;
      amountCents: number;
      details: string;
      photos: PhotoEvidence[];
      deliveredAt: string;
      eligibleUntil: string;
      status: ClaimStatus;
    }
  | { ok: false; code: string; message: string };

const PHOTO_PATH = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,80}$/i;
const MAX_PHOTOS = 6;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export function isClaimType(value: unknown): value is ClaimType {
  return typeof value === "string" && (CLAIM_TYPES as readonly string[]).includes(value);
}

export function careWindowOpen(deliveredAt: string | null, now: Date, hours = CARE_WINDOW_HOURS): boolean {
  if (!deliveredAt) return false;
  const home = new Date(deliveredAt);
  if (Number.isNaN(home.getTime())) return false;
  return now.getTime() < home.getTime() + hours * 60 * 60 * 1000;
}

export function eligibleUntilIso(deliveredAt: string, hours = CARE_WINDOW_HOURS): string {
  return new Date(new Date(deliveredAt).getTime() + hours * 60 * 60 * 1000).toISOString();
}

export function paidLostDamagedCents(existing: readonly ExistingClaim[]): number {
  return existing
    .filter((c) => c.type === "lost_damaged" && c.status !== "denied")
    .reduce((sum, c) => sum + (c.amountCents ?? 0), 0);
}

function readPhotos(raw: unknown): PhotoEvidence[] | { error: string } {
  if (raw == null) return [];
  if (!Array.isArray(raw)) return { error: "Photos need to be a list." };
  if (raw.length > MAX_PHOTOS) return { error: "Add up to 6 photos." };
  const photos: PhotoEvidence[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) return { error: "Each photo needs a stored path." };
    const row = item as Record<string, unknown>;
    if (typeof row.path !== "string" || !PHOTO_PATH.test(row.path)) return { error: "Each photo needs a stored path." };
    if (row.contentType !== "image/jpeg" && row.contentType !== "image/png") {
      return { error: "Photos must be JPEG or PNG." };
    }
    if (typeof row.byteLength !== "number" || !Number.isInteger(row.byteLength) || row.byteLength < 1 || row.byteLength > MAX_PHOTO_BYTES) {
      return { error: "Each photo must be under 8 MB." };
    }
    if (typeof row.capturedAt !== "string" || Number.isNaN(new Date(row.capturedAt).getTime())) {
      return { error: "Each photo needs the time it was taken." };
    }
    photos.push({
      path: row.path,
      contentType: row.contentType,
      byteLength: row.byteLength,
      capturedAt: row.capturedAt,
    });
  }
  return photos;
}

function readDetails(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  return text.length >= 2 && text.length <= 500 ? text : null;
}

/**
 * Server-side eligibility for Rapidual's published guarantee:
 * free rewash or full refund within 48 hours of delivery, and lost/damaged
 * coverage up to $100 per order.
 */
export function evaluateClaim(input: {
  userId: string;
  order: ClaimOrderSnapshot | null;
  request: ClaimRequest;
  existing: readonly ExistingClaim[];
  now: Date;
}): Eligibility {
  const order = input.order;
  if (!order || order.userId !== input.userId) {
    return { ok: false, code: "not_found", message: "That order is gone." };
  }
  if (order.stage !== "delivered" || !order.deliveredAt) {
    return { ok: false, code: "not_delivered", message: "A claim opens after the order is delivered." };
  }
  if (!isClaimType(input.request.type)) {
    return { ok: false, code: "bad_type", message: "Choose a rewash, a refund, or lost and damaged coverage." };
  }
  const details = readDetails(input.request.details);
  if (!details) return { ok: false, code: "details", message: "Tell us what happened, in a sentence or two." };
  const photos = readPhotos(input.request.photos);
  if ("error" in photos) return { ok: false, code: "photos", message: photos.error };

  const type = input.request.type;
  const deliveredAt = order.deliveredAt;
  const until = eligibleUntilIso(deliveredAt);

  if (type === "rewash" || type === "refund") {
    if (!careWindowOpen(deliveredAt, input.now)) {
      return { ok: false, code: "window_closed", message: "A free rewash or a full refund is for the first 48 hours." };
    }
    if (input.existing.some((c) => (c.type === "rewash" || c.type === "refund") && c.status !== "denied")) {
      return { ok: false, code: "already_asked", message: "You already asked us to make this order right." };
    }
    if (type === "refund" && (!order.paid || !order.amountCents || order.amountCents <= 0)) {
      return { ok: false, code: "unpaid", message: "A refund needs a paid order." };
    }
    if (type === "rewash" && photos.length === 0) {
      return { ok: false, code: "photos", message: "Add a photo of the laundry that isn't right." };
    }
    return {
      ok: true,
      type,
      amountCents: type === "refund" ? order.amountCents ?? 0 : 0,
      details,
      photos,
      deliveredAt,
      eligibleUntil: until,
      status: "founder_review",
    };
  }

  const asked = input.request.amountCents;
  if (typeof asked !== "number" || !Number.isInteger(asked) || asked < 1) {
    return { ok: false, code: "amount", message: "Enter the amount you're asking for." };
  }
  if (asked > LOST_DAMAGED_CAP_CENTS) {
    return { ok: false, code: "cap", message: "Lost or damaged items are covered up to $100 an order." };
  }
  const already = paidLostDamagedCents(input.existing);
  if (already + asked > LOST_DAMAGED_CAP_CENTS) {
    return { ok: false, code: "cap", message: "Lost or damaged items are covered up to $100 an order." };
  }
  if (photos.length === 0) {
    return { ok: false, code: "photos", message: "Add a photo of the lost or damaged item." };
  }
  return {
    ok: true,
    type,
    amountCents: asked,
    details,
    photos,
    deliveredAt,
    eligibleUntil: until,
    status: "founder_review",
  };
}

export interface FounderEscalation {
  toEmail: string;
  toPhone: string;
  subject: string;
  claimId: string;
  orderId: string;
  type: ClaimType;
  amountCents: number;
  details: string;
  photoPaths: string[];
  status: ClaimStatus;
}

export function founderEscalation(input: {
  claimId: string;
  orderId: string;
  type: ClaimType;
  amountCents: number;
  details: string;
  photoPaths: string[];
  status: ClaimStatus;
}): FounderEscalation {
  const label = input.type === "lost_damaged" ? "lost or damaged" : input.type;
  return {
    toEmail: FOUNDER_EMAIL,
    toPhone: FOUNDER_PHONE,
    subject: `Rapidual claim: ${label} on order ${input.orderId}`,
    claimId: input.claimId,
    orderId: input.orderId,
    type: input.type,
    amountCents: input.amountCents,
    details: input.details,
    photoPaths: input.photoPaths,
    status: input.status,
  };
}
