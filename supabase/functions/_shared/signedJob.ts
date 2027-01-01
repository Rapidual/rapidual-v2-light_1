import { secretsEqual } from "../../../packages/utils/src/billing.ts";

/** A signed request is good for ten minutes, so a copied one can't be replayed later. */
export const SIGNATURE_MAX_AGE_SECONDS = 600;

export async function signBody(body: string, secret: string): Promise<string> {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, bytes.encode(body));
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A job in the database signs its body with a shared secret. The secret itself is never sent. */
export async function signedByJob(body: string, signature: string | null, secret: string | null, now: Date): Promise<boolean> {
  if (!secret || !signature) return false;
  if (!secretsEqual(signature, await signBody(body, secret))) return false;
  try {
    const at = (JSON.parse(body) as { requested_at?: unknown }).requested_at;
    return typeof at === "number" && Math.abs(now.getTime() / 1000 - at) <= SIGNATURE_MAX_AGE_SECONDS;
  } catch {
    return false;
  }
}
