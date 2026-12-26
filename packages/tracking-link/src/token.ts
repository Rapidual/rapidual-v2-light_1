/**
 * Opaque, revocable tracking tokens. The public string is random plus an
 * HMAC-SHA256 tag. Only the SHA-256 of the public string is stored.
 */

import { bytesToBase64Url, hmacSha256, randomBytes, sha256Hex, timingSafeEqual } from "./crypto.ts";

export const TOKEN_PREFIX = "rdl1";
export const DEFAULT_TTL_DAYS_AFTER_DELIVERY = 7;
export const DEFAULT_TTL_DAYS_BEFORE_DELIVERY = 14;
export const TOKEN_MAC_BYTES = 32;
export const TOKEN_NONCE_BYTES = 32;

const TOKEN_RE = /^rdl1\.([A-Za-z0-9_-]{40,48})\.([A-Za-z0-9_-]{40,48})$/;

export type TrackingTokenStatus = "ok" | "expired" | "revoked" | "invalid";

export interface TrackingTokenRecord {
  tokenHash: string;
  orderId: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface MintedTrackingToken {
  token: string;
  tokenHash: string;
}

export function isTrackingTokenShape(value: string): boolean {
  return TOKEN_RE.test(value.trim());
}

export async function hashTrackingToken(token: string): Promise<string> {
  return sha256Hex(token.trim());
}

async function macFor(secret: string, nonce: string): Promise<Uint8Array> {
  return hmacSha256(secret, `${TOKEN_PREFIX}.${nonce}`);
}

export async function mintTrackingToken(secret: string): Promise<MintedTrackingToken> {
  if (!secret || secret.length < 16) {
    throw new Error("TRACKING_LINK_SECRET must be at least 16 characters");
  }
  const nonce = bytesToBase64Url(randomBytes(TOKEN_NONCE_BYTES));
  const mac = bytesToBase64Url(await macFor(secret, nonce));
  const token = `${TOKEN_PREFIX}.${nonce}.${mac}`;
  return { token, tokenHash: await hashTrackingToken(token) };
}

export async function verifyTrackingTokenMac(token: string, secret: string): Promise<boolean> {
  const trimmed = token.trim();
  const match = TOKEN_RE.exec(trimmed);
  if (!match || !secret) return false;
  const nonce = match[1]!;
  const given = match[2]!;
  const expected = bytesToBase64Url(await macFor(secret, nonce));
  const givenBytes = new TextEncoder().encode(given);
  const expectedBytes = new TextEncoder().encode(expected);
  return timingSafeEqual(givenBytes, expectedBytes);
}

export function expiryAfterDelivery(
  deliveredAt: Date | string | null,
  now: Date = new Date(),
  ttlDaysAfterDelivery = DEFAULT_TTL_DAYS_AFTER_DELIVERY,
  ttlDaysBeforeDelivery = DEFAULT_TTL_DAYS_BEFORE_DELIVERY,
): Date {
  const days = deliveredAt ? ttlDaysAfterDelivery : ttlDaysBeforeDelivery;
  const start = deliveredAt ? new Date(deliveredAt) : now;
  const base = Number.isNaN(start.getTime()) ? now : start;
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

export function trackingTokenStatus(record: TrackingTokenRecord | null, now: Date = new Date()): TrackingTokenStatus {
  if (!record) return "invalid";
  if (record.revokedAt) return "revoked";
  const expires = new Date(record.expiresAt);
  if (Number.isNaN(expires.getTime()) || expires.getTime() <= now.getTime()) return "expired";
  return "ok";
}

export function readSigningSecret(env: Record<string, string | undefined> = {}): string | null {
  const secret = env.TRACKING_LINK_SECRET?.trim();
  if (!secret || secret.length < 16) return null;
  if (secret.includes("YOUR_") || secret === "placeholder") return null;
  return secret;
}
