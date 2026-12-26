import { pushBodySignature } from "../_shared/pushPlan.ts";
import type { PushAdapter, PushPayload, SendResult } from "../_shared/notify/types.ts";

const EXPO = /^(ExponentPushToken|ExpoPushToken)\[/;

/**
 * Current phones register Expo tokens. Those still go through send-push, which
 * already owns quiet hours, the inbox, and dedupe. Raw APNs tokens use the
 * APNs adapter. Dry-run records both and calls neither.
 */
export class ExpoOrApnsAdapter implements PushAdapter {
  readonly name: string;
  constructor(
    private readonly inner: PushAdapter,
    private readonly sendExpo: ((payload: PushPayload) => Promise<SendResult>) | null,
  ) {
    this.name = inner.name;
  }

  send(payload: PushPayload): Promise<SendResult> {
    if (!EXPO.test(payload.token)) return this.inner.send(payload);
    if (this.inner.name === "apns-dry-run" || !this.sendExpo) return this.inner.send(payload);
    return this.sendExpo(payload);
  }
}

export async function postSendPush(input: {
  url: string;
  secret: string;
  userId: string;
  payload: PushPayload;
  fetchImpl?: typeof fetch;
}): Promise<SendResult> {
  const body = JSON.stringify({
    userId: input.userId,
    title: input.payload.title,
    body: input.payload.body,
    dedupeKey: input.payload.idempotencyKey,
    url: input.payload.url,
  });
  try {
    const signature = await pushBodySignature(input.secret, body);
    const response = await (input.fetchImpl ?? fetch)(input.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-push-signature": signature },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    if (!response.ok) return { ok: false, dryRun: false, provider: "send-push", detail: `send-push returned ${response.status}` };
    return { ok: true, dryRun: false, provider: "send-push", detail: null };
  } catch {
    return { ok: false, dryRun: false, provider: "send-push", detail: "send-push could not be reached" };
  }
}
