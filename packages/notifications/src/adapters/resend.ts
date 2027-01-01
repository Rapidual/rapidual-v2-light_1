/**
 * Resend transactional email adapter. The API key and from-address come from env.
 */
import { classifyFailure } from "../retry.ts";
import type { ProviderResult } from "../types.ts";
import { dryRunId, type EmailAdapter, type EmailSendInput } from "./types.ts";

export const RESEND_URL = "https://api.resend.com/emails";

export interface ResendCredentials {
  apiKey: string;
  from: string;
}

export function resendCredentialsFromEnv(env: Record<string, string | undefined>): ResendCredentials | null {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.COMMS_EMAIL_FROM?.trim() || env.RESEND_FROM?.trim();
  if (!apiKey || !from) return null;
  return { apiKey, from };
}

export function buildResendBody(input: EmailSendInput, from: string): Record<string, unknown> {
  return {
    from,
    to: [input.target.to],
    subject: input.message.emailSubject,
    html: input.message.emailHtml,
    text: input.message.emailText,
  };
}

export function readResendFailure(status: number, body: string): ProviderResult {
  let code = `http_${status}`;
  try {
    const parsed = JSON.parse(body) as { name?: unknown; message?: unknown };
    if (typeof parsed.name === "string" && parsed.name) code = parsed.name;
  } catch {
    // Keep the HTTP status.
  }
  return {
    ok: false,
    dryRun: false,
    errorCode: code,
    errorMessage: code,
    failureClass: classifyFailure(code, status),
  };
}

export function createResendAdapter(options: {
  credentials: ResendCredentials | null;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
}): EmailAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    channel: "email",
    async send(input) {
      if (options.dryRun || !options.credentials) {
        return { ok: true, dryRun: true, providerMessageId: dryRunId("email", input.idempotencyKey) };
      }
      try {
        const response = await fetchImpl(RESEND_URL, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.credentials.apiKey}`,
            "content-type": "application/json",
            "idempotency-key": input.idempotencyKey,
          },
          body: JSON.stringify(buildResendBody(input, options.credentials.from)),
        });
        const text = await response.text();
        if (response.ok) {
          let id = input.idempotencyKey;
          try {
            const parsed = JSON.parse(text) as { id?: unknown };
            if (typeof parsed.id === "string" && parsed.id) id = parsed.id;
          } catch {
            // Fall back to the idempotency key.
          }
          return { ok: true, dryRun: false, providerMessageId: id };
        }
        return readResendFailure(response.status, text);
      } catch (error) {
        return {
          ok: false,
          dryRun: false,
          errorCode: "resend_unreachable",
          errorMessage: error instanceof Error ? error.message : "resend_unreachable",
          failureClass: "transient",
        };
      }
    },
  };
}
