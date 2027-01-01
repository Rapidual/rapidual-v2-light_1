/**
 * APNs HTTP/2 payload builder and adapter.
 * Keys are read from the caller at runtime. Nothing here stores a secret.
 */
import { encodeBase64Url, pemToPkcs8 } from "../crypto.ts";
import { classifyFailure, deactivatesApnsToken } from "../retry.ts";
import type { ProviderResult } from "../types.ts";
import { dryRunId, type PushAdapter, type PushSendInput } from "./types.ts";

export const APNS_PRODUCTION_HOST = "https://api.push.apple.com";
export const APNS_SANDBOX_HOST = "https://api.sandbox.push.apple.com";

export interface ApnsCredentials {
  keyId: string;
  teamId: string;
  privateKeyPem: string;
  bundleId: string;
  production: boolean;
}

export interface ApnsPayload {
  aps: {
    alert: { title: string; body: string };
    sound: "default";
    "thread-id": string;
    "interruption-level": "time-sensitive" | "active";
  };
  orderId: string;
  milestone: string;
  url?: string;
}

export interface ApnsRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export function buildApnsPayload(input: PushSendInput): ApnsPayload {
  const payload: ApnsPayload = {
    aps: {
      alert: { title: input.message.title, body: input.message.body },
      sound: "default",
      "thread-id": input.orderId,
      "interruption-level": input.milestone === "driver_arriving_soon" || input.milestone === "retail_item_substitution"
        ? "time-sensitive"
        : "active",
    },
    orderId: input.orderId,
    milestone: input.milestone,
  };
  if (input.url) payload.url = input.url;
  return payload;
}

export async function signApnsJwt(credentials: ApnsCredentials, now: Date = new Date()): Promise<string> {
  const header = encodeBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "ES256", kid: credentials.keyId })));
  const claims = encodeBase64Url(new TextEncoder().encode(JSON.stringify({
    iss: credentials.teamId,
    iat: Math.floor(now.getTime() / 1000),
  })));
  const unsigned = `${header}.${claims}`;
  const pkcs8 = pemToPkcs8(credentials.privateKeyPem);
  const pkcs8Copy = new Uint8Array(pkcs8.byteLength);
  pkcs8Copy.set(pkcs8);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8Copy.buffer,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${encodeBase64Url(signature)}`;
}

export async function buildApnsRequest(
  input: PushSendInput,
  credentials: ApnsCredentials,
  jwt: string,
): Promise<ApnsRequest> {
  const host = credentials.production ? APNS_PRODUCTION_HOST : APNS_SANDBOX_HOST;
  const headers: Record<string, string> = {
    authorization: `bearer ${jwt}`,
    "apns-topic": credentials.bundleId || input.target.bundleId,
    "apns-push-type": "alert",
    "apns-priority": "10",
    "apns-id": crypto.randomUUID(),
    "apns-collapse-id": input.idempotencyKey.slice(0, 64),
    "content-type": "application/json",
  };
  if (input.ttlSeconds != null) {
    headers["apns-expiration"] = String(Math.floor(Date.now() / 1000) + input.ttlSeconds);
  }
  return {
    url: `${host}/3/device/${input.target.token}`,
    headers,
    body: JSON.stringify(buildApnsPayload(input)),
  };
}

export function readApnsFailure(status: number, body: string): ProviderResult {
  let reason = `http_${status}`;
  try {
    const parsed = JSON.parse(body) as { reason?: unknown };
    if (typeof parsed.reason === "string" && parsed.reason) reason = parsed.reason;
  } catch {
    // Keep the HTTP status when Apple did not return JSON.
  }
  return {
    ok: false,
    dryRun: false,
    errorCode: reason,
    errorMessage: reason,
    failureClass: classifyFailure(reason, status),
    deactivateToken: deactivatesApnsToken(reason),
  };
}

export function credentialsFromEnv(env: Record<string, string | undefined>): ApnsCredentials | null {
  const keyId = env.APNS_KEY_ID?.trim();
  const teamId = env.APNS_TEAM_ID?.trim();
  const privateKeyPem = env.APNS_PRIVATE_KEY?.trim();
  const bundleId = env.APNS_BUNDLE_ID?.trim();
  if (!keyId || !teamId || !privateKeyPem || !bundleId) return null;
  return {
    keyId,
    teamId,
    privateKeyPem,
    bundleId,
    production: env.APNS_PRODUCTION === "1" || env.APNS_PRODUCTION === "true",
  };
}

export function createApnsAdapter(options: {
  credentials: ApnsCredentials | null;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): PushAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    channel: "push",
    async send(input) {
      if (options.dryRun || !options.credentials) {
        return { ok: true, dryRun: true, providerMessageId: dryRunId("push", input.idempotencyKey) };
      }
      try {
        const jwt = await signApnsJwt(options.credentials, options.now?.() ?? new Date());
        const request = await buildApnsRequest(input, options.credentials, jwt);
        const response = await fetchImpl(request.url, { method: "POST", headers: request.headers, body: request.body });
        const text = await response.text();
        if (response.ok) {
          return {
            ok: true,
            dryRun: false,
            providerMessageId: response.headers.get("apns-id") || input.idempotencyKey,
          };
        }
        return readApnsFailure(response.status, text);
      } catch (error) {
        return {
          ok: false,
          dryRun: false,
          errorCode: "apns_unreachable",
          errorMessage: error instanceof Error ? error.message : "apns_unreachable",
          failureClass: "transient",
        };
      }
    },
  };
}
