/**
 * Sign in with Apple: turn a one-time authorization code into a token, and
 * revoke a token. Apple's guide is TN3194. The code is single use and lasts
 * five minutes. The client id for a native sign-in is the app's bundle id.
 */

const TOKEN_URL = "https://appleid.apple.com/auth/token";
const REVOKE_URL = "https://appleid.apple.com/auth/revoke";
/** Public. The app that customers sign in from. */
export const APPLE_BUNDLE_ID = "com.rapidual.consumer";

export interface AppleKey {
  clientId: string;
  teamId: string;
  keyId: string;
  /** The .p8 file's text. */
  privateKey: string;
}

export interface AppleToken {
  token: string;
  tokenType: "refresh_token" | "access_token";
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Null when any part is missing. Half a key can only fail at Apple. */
export function appleKey(env: (name: string) => string | undefined): AppleKey | null {
  const teamId = env("APPLE_TEAM_ID")?.trim();
  const keyId = env("APPLE_KEY_ID")?.trim();
  // Secrets are often stored on one line, with \n written out.
  const privateKey = env("APPLE_PRIVATE_KEY")?.replace(/\\n/g, "\n").trim();
  if (!teamId || !keyId || !privateKey) return null;
  return { clientId: env("APPLE_CLIENT_ID")?.trim() || APPLE_BUNDLE_ID, teamId, keyId, privateKey };
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Apple's client secret is a short JWT signed with our key. It is made for each
 * request, so there is no stored one to expire after six months and quietly
 * stop revokes.
 */
export async function appleClientSecret(key: AppleKey, now: Date): Promise<string> {
  const text = new TextEncoder();
  const der = Uint8Array.from(atob(key.privateKey.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const signingKey = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const issued = Math.floor(now.getTime() / 1000);
  const part = (value: unknown) => base64Url(text.encode(JSON.stringify(value)));
  const unsigned = `${part({ alg: "ES256", kid: key.keyId })}.${part({
    iss: key.teamId, iat: issued, exp: issued + 300, aud: "https://appleid.apple.com", sub: key.clientId,
  })}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey, text.encode(unsigned));
  return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
}

async function post(url: string, key: AppleKey, fields: Record<string, string>, fetcher: Fetch): Promise<Response> {
  return fetcher(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: key.clientId, client_secret: await appleClientSecret(key, new Date()), ...fields }),
    signal: AbortSignal.timeout(10_000),
  });
}

/** The person a token is for. It came straight from Apple over TLS, so the signature is not checked again. */
function subjectOf(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const claims = JSON.parse(atob((idToken.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown };
    return typeof claims.sub === "string" ? claims.sub : null;
  } catch {
    return null;
  }
}

export type ExchangeResult =
  | { status: "ok"; token: AppleToken; subject: string | null }
  /** Apple refused this code: used, expired, or not ours. A new sign-in is needed. */
  | { status: "bad_code" }
  /** Apple is down, or our key is wrong. Trying the same thing later can work. */
  | { status: "unavailable"; reason: string };

export async function exchangeAppleCode(key: AppleKey, code: string, fetcher: Fetch): Promise<ExchangeResult> {
  try {
    const response = await post(TOKEN_URL, key, { code, grant_type: "authorization_code" }, fetcher);
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok) {
      return body?.error === "invalid_grant"
        ? { status: "bad_code" }
        : { status: "unavailable", reason: `token ${response.status} ${typeof body?.error === "string" ? body.error : ""}`.trim() };
    }
    const subject = subjectOf(body?.id_token);
    if (typeof body?.refresh_token === "string") {
      return { status: "ok", token: { token: body.refresh_token, tokenType: "refresh_token" }, subject };
    }
    if (typeof body?.access_token === "string") {
      return { status: "ok", token: { token: body.access_token, tokenType: "access_token" }, subject };
    }
    return { status: "unavailable", reason: "token reply had no token" };
  } catch (error) {
    return { status: "unavailable", reason: error instanceof Error ? error.name : "error" };
  }
}

/** Null when revoked. Apple also answers 200 for a token that was already revoked. */
export async function revokeAppleToken(key: AppleKey, token: AppleToken, fetcher: Fetch): Promise<string | null> {
  try {
    const response = await post(REVOKE_URL, key, { token: token.token, token_type_hint: token.tokenType }, fetcher);
    await response.body?.cancel();
    return response.ok ? null : `revoke ${response.status}`;
  } catch (error) {
    return error instanceof Error ? error.name : "error";
  }
}

export interface AppleDeletion {
  key: AppleKey | null;
  /** This account signs in with Apple. */
  usesApple: boolean;
  /** Apple's id for the person on this account. */
  subject: string | null;
  /** From the Apple prompt the app shows just before it asks to delete. */
  code: string | null;
  stored: AppleToken | null;
  /** Keeps a new token, so a retry can still revoke it. */
  save: (token: AppleToken) => Promise<void>;
  fetcher: Fetch;
  warn: (message: string) => void;
}

/**
 * Revokes Sign in with Apple for an account that is being deleted. Throws when
 * a revoke should have worked and did not, so the caller stops, keeps the login,
 * and the customer can try again. Without our key or a token there is nothing to
 * send Apple. TN3194 says to finish the deletion anyway and show the customer how to
 * remove the app from their Apple account themselves: "by_hand".
 */
export async function revokeAppleForDeletion(input: AppleDeletion): Promise<"revoked" | "nothing_to_revoke" | "by_hand"> {
  if (!input.usesApple && !input.stored) return "nothing_to_revoke";
  const { key } = input;
  if (!key) {
    input.warn("set APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY. Sign in with Apple was not revoked, and the customer was shown how. The deletion continues");
    return "by_hand";
  }

  let token = input.stored;
  if (input.code) {
    const exchanged = await exchangeAppleCode(key, input.code, input.fetcher);
    if (exchanged.status === "unavailable") throw new Error(`Apple ${exchanged.reason}`);
    if (exchanged.status === "ok") {
      if (input.subject && exchanged.subject && exchanged.subject !== input.subject) {
        // The phone is signed in to a different Apple account. That is not ours to revoke.
        input.warn("the Apple prompt was confirmed with a different Apple account");
      } else {
        token = exchanged.token;
        await input.save(exchanged.token);
      }
    }
  }
  if (!token) {
    input.warn("no Apple token for this account, so Sign in with Apple was not revoked. The deletion continues");
    return "by_hand";
  }
  const failure = await revokeAppleToken(key, token, input.fetcher);
  if (failure) throw new Error(`Apple ${failure}`);
  return "revoked";
}
