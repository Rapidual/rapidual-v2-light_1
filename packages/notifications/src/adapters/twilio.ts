/**
 * Twilio SMS adapter. Account SID, auth token, and from-number come from env at runtime.
 */
import { classifyFailure } from "../retry.ts";
import type { ProviderResult } from "../types.ts";
import { dryRunId, type SmsAdapter, type SmsSendInput } from "./types.ts";

export interface TwilioCredentials {
  accountSid: string;
  authToken: string;
  fromNumber: string;
}

export function twilioCredentialsFromEnv(env: Record<string, string | undefined>): TwilioCredentials | null {
  const accountSid = env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = env.TWILIO_AUTH_TOKEN?.trim();
  const fromNumber = env.TWILIO_FROM_NUMBER?.trim();
  if (!accountSid || !authToken || !fromNumber) return null;
  return { accountSid, authToken, fromNumber };
}

export function twilioMessagesUrl(accountSid: string): string {
  return `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
}

export function readTwilioFailure(status: number, body: string): ProviderResult {
  let code = `http_${status}`;
  let message = code;
  try {
    const parsed = JSON.parse(body) as { code?: unknown; message?: unknown };
    if (typeof parsed.code === "number" || typeof parsed.code === "string") code = String(parsed.code);
    if (typeof parsed.message === "string" && parsed.message) message = parsed.message;
  } catch {
    // Keep the HTTP status.
  }
  const unsubscribed = code === "21610";
  return {
    ok: false,
    dryRun: false,
    errorCode: unsubscribed ? "unsubscribed" : code,
    errorMessage: message,
    failureClass: classifyFailure(unsubscribed ? "unsubscribed" : code, status),
  };
}

export function createTwilioAdapter(options: {
  credentials: TwilioCredentials | null;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
  statusCallbackUrl?: string | null;
}): SmsAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    channel: "sms",
    async send(input: SmsSendInput) {
      if (options.dryRun || !options.credentials) {
        return { ok: true, dryRun: true, providerMessageId: dryRunId("sms", input.idempotencyKey) };
      }
      const body = new URLSearchParams({
        To: input.target.to,
        From: options.credentials.fromNumber,
        Body: input.message.sms,
      });
      if (options.statusCallbackUrl) body.set("StatusCallback", options.statusCallbackUrl);
      try {
        const response = await fetchImpl(twilioMessagesUrl(options.credentials.accountSid), {
          method: "POST",
          headers: {
            authorization: `Basic ${btoa(`${options.credentials.accountSid}:${options.credentials.authToken}`)}`,
            "content-type": "application/x-www-form-urlencoded",
            "idempotency-key": input.idempotencyKey,
          },
          body,
        });
        const text = await response.text();
        if (response.ok) {
          let sid = input.idempotencyKey;
          try {
            const parsed = JSON.parse(text) as { sid?: unknown };
            if (typeof parsed.sid === "string" && parsed.sid) sid = parsed.sid;
          } catch {
            // Fall back to the idempotency key.
          }
          return { ok: true, dryRun: false, providerMessageId: sid };
        }
        return readTwilioFailure(response.status, text);
      } catch (error) {
        return {
          ok: false,
          dryRun: false,
          errorCode: "twilio_unreachable",
          errorMessage: error instanceof Error ? error.message : "twilio_unreachable",
          failureClass: "transient",
        };
      }
    },
  };
}
