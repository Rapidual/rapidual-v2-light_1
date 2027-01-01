/**
 * HMAC helpers for Shopify and Square webhooks. Comparison is constant-time
 * on the decoded bytes so a mismatch never leaks how far it matched.
 */

const encoder = new TextEncoder();

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) mismatch |= a[i]! ^ b[i]!;
  return mismatch === 0;
}

export function timingSafeEqualText(a: string, b: string): boolean {
  return timingSafeEqual(encoder.encode(a), encoder.encode(b));
}

function decodeBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function encodeBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]!);
  return btoa(binary);
}

export async function hmacSha256(secret: string, payload: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return new Uint8Array(signed);
}

export async function hmacSha256Base64(secret: string, payload: string): Promise<string> {
  const bytes = await hmacSha256(secret, payload);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return encodeBase64(copy.buffer);
}

/** Shopify signs the raw body. Header is `X-Shopify-Hmac-Sha256`, base64. */
export async function verifyShopifyHmac(rawBody: string, header: string | null | undefined, secret: string | null | undefined): Promise<boolean> {
  if (!header || !secret) return false;
  const given = decodeBase64(header.trim());
  if (!given) return false;
  const expected = await hmacSha256(secret, rawBody);
  return timingSafeEqual(given, expected);
}

/**
 * Square signs `notificationUrl + rawBody` with the webhook signature key.
 * Header is `x-square-hmacsha256-signature`, base64.
 */
export async function verifySquareSignature(
  rawBody: string,
  header: string | null | undefined,
  signatureKey: string | null | undefined,
  notificationUrl: string | null | undefined,
): Promise<boolean> {
  if (!header || !signatureKey || !notificationUrl) return false;
  const given = decodeBase64(header.trim());
  if (!given) return false;
  const expected = await hmacSha256(signatureKey, notificationUrl + rawBody);
  return timingSafeEqual(given, expected);
}

export async function signShopifyBody(rawBody: string, secret: string): Promise<string> {
  return hmacSha256Base64(secret, rawBody);
}

export async function signSquareBody(rawBody: string, signatureKey: string, notificationUrl: string): Promise<string> {
  return hmacSha256Base64(signatureKey, notificationUrl + rawBody);
}
