import { json } from "../_shared/cors.ts";
import {
  formParams,
  parseResendReceipt,
  parseTwilioReceipt,
  verifyResendSignature,
  verifyTwilioSignature,
  type NormalizedReceipt,
} from "../../../packages/notifications/src/index.ts";

export interface WebhookDeps {
  now: () => Date;
  twilioAuthToken: string | null;
  twilioWebhookUrl: string | null;
  resendSecret: string | null;
  record: (receipt: NormalizedReceipt, payload: Record<string, unknown>) => Promise<void>;
}

function header(req: Request, name: string): string | null {
  return req.headers.get(name);
}

export async function handleWebhook(req: Request, deps: WebhookDeps): Promise<Response> {
  if (req.method !== "POST") return json({ ok: false, code: "method_not_allowed" }, 405);
  const body = await req.text();
  const contentType = req.headers.get("content-type") ?? "";

  if (contentType.includes("application/x-www-form-urlencoded") || header(req, "x-twilio-signature")) {
    const params = formParams(body);
    const url = deps.twilioWebhookUrl || new URL(req.url).toString();
    const ok = await verifyTwilioSignature({
      url,
      params,
      signature: header(req, "x-twilio-signature"),
      authToken: deps.twilioAuthToken,
    });
    if (!ok) return json({ ok: false, code: "forbidden" }, 403);
    const receipt = parseTwilioReceipt(params);
    if (!receipt) return json({ ok: true, ignored: true });
    await deps.record(receipt, params);
    return json({ ok: true, provider: "twilio", event: receipt.eventType });
  }

  const ok = await verifyResendSignature({
    body,
    svixId: header(req, "svix-id"),
    svixTimestamp: header(req, "svix-timestamp"),
    svixSignature: header(req, "svix-signature"),
    secret: deps.resendSecret,
    now: deps.now(),
  });
  if (!ok) return json({ ok: false, code: "forbidden" }, 403);
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return json({ ok: false, code: "bad_request" }, 400);
  }
  const receipt = parseResendReceipt(payload);
  if (!receipt) return json({ ok: true, ignored: true });
  await deps.record(receipt, (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>);
  return json({ ok: true, provider: "resend", event: receipt.eventType });
}
