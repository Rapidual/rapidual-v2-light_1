import { secretsEqual } from "../../../packages/utils/src/billing.ts";

/** A signed request is good for ten minutes, so a copied one can't be replayed later. */
export const SIGNATURE_MAX_AGE_SECONDS = 600;

export async function signBody(body: string, secret: string): Promise<string> {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, bytes.encode(body));
  return [...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The nightly job in the database signs its body with the shared secret. */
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

/** The nightly job, or a signed-in admin. */
export async function authorize(
  request: { authorization: string | null; signature: string | null; body: string },
  deps: {
    secret: string | null;
    now: Date;
    lookupUser: (authorization: string) => Promise<{ id: string } | null>;
    isAdmin: (userId: string) => Promise<boolean>;
  },
): Promise<boolean> {
  if (await signedByJob(request.body, request.signature, deps.secret, deps.now)) return true;
  if (!request.authorization) return false;
  const user = await deps.lookupUser(request.authorization);
  return user ? deps.isAdmin(user.id) : false;
}
