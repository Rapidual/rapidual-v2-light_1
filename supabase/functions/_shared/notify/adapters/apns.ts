import type { PushAdapter, PushPayload, SendResult } from "../types.ts";

export interface ApnsKey {
  teamId: string;
  keyId: string;
  privateKey: string;
  bundleId: string;
  production: boolean;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const recorded: PushPayload[] = [];

/** Test and CI adapter. Records the payload and never talks to Apple. */
export class DryRunApnsAdapter implements PushAdapter {
  readonly name = "apns-dry-run";
  readonly sent: PushPayload[] = [];

  send(payload: PushPayload): Promise<SendResult> {
    this.sent.push(payload);
    recorded.push(payload);
    return Promise.resolve({ ok: true, dryRun: true, provider: this.name, detail: null });
  }
}

export function dryRunPushes(): readonly PushPayload[] {
  return recorded;
}

export function resetDryRunPushes(): void {
  recorded.length = 0;
}

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** APNs provider token. Same PKCS#8 .p8 shape Sign in with Apple already uses. */
export async function apnsProviderToken(key: ApnsKey, now: Date): Promise<string> {
  const text = new TextEncoder();
  const der = Uint8Array.from(atob(key.privateKey.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const signingKey = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const issued = Math.floor(now.getTime() / 1000);
  const part = (value: unknown) => base64Url(text.encode(JSON.stringify(value)));
  const unsigned = `${part({ alg: "ES256", kid: key.keyId })}.${part({ iss: key.teamId, iat: issued })}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey, text.encode(unsigned));
  return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
}

export function apnsHost(production: boolean): string {
  return production ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com";
}

/** Live APNs. Used only when the .p8 and ids are present. */
export class LiveApnsAdapter implements PushAdapter {
  readonly name = "apns";
  constructor(
    private readonly key: ApnsKey,
    private readonly sendFetch: FetchLike,
    private readonly now: () => Date,
  ) {}

  async send(payload: PushPayload): Promise<SendResult> {
    if (payload.token.startsWith("ExponentPushToken") || payload.token.startsWith("ExpoPushToken")) {
      return { ok: false, dryRun: false, provider: this.name, detail: "expo token needs the existing send-push path" };
    }
    const token = payload.token.replace(/\s/g, "");
    if (!/^[0-9a-fA-F]{64,}$/.test(token)) {
      return { ok: false, dryRun: false, provider: this.name, detail: "device token is not an APNs token" };
    }
    try {
      const jwt = await apnsProviderToken(this.key, this.now());
      const response = await this.sendFetch(`${apnsHost(this.key.production)}/3/device/${token}`, {
        method: "POST",
        headers: {
          authorization: `bearer ${jwt}`,
          "apns-topic": this.key.bundleId,
          "apns-push-type": "alert",
          "apns-id": payload.idempotencyKey.slice(0, 36),
          "content-type": "application/json",
        },
        body: JSON.stringify({
          aps: { alert: { title: payload.title, body: payload.body }, sound: "default" },
          url: payload.url,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      await response.body?.cancel();
      if (!response.ok) return { ok: false, dryRun: false, provider: this.name, detail: `apns returned ${response.status}` };
      return { ok: true, dryRun: false, provider: this.name, detail: null };
    } catch (error) {
      const detail = error instanceof DOMException && error.name === "TimeoutError" ? "apns timed out" : "apns could not be reached";
      return { ok: false, dryRun: false, provider: this.name, detail };
    }
  }
}

export function readApnsKey(env: (name: string) => string | undefined): ApnsKey | null {
  const teamId = env("APNS_TEAM_ID")?.trim();
  const keyId = env("APNS_KEY_ID")?.trim();
  const privateKey = env("APNS_PRIVATE_KEY")?.replace(/\\n/g, "\n").trim();
  const bundleId = env("APNS_BUNDLE_ID")?.trim() || "com.rapidual.consumer";
  if (!teamId || !keyId || !privateKey) return null;
  return { teamId, keyId, privateKey, bundleId, production: env("APNS_PRODUCTION") === "true" };
}
