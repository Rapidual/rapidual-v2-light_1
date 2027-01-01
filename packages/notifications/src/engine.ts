import { createApnsAdapter, credentialsFromEnv } from "./adapters/apns.ts";
import { createDryRunAdapters } from "./adapters/dryRun.ts";
import { createResendAdapter, resendCredentialsFromEnv } from "./adapters/resend.ts";
import { createTwilioAdapter, twilioCredentialsFromEnv } from "./adapters/twilio.ts";
import type { ChannelAdapters } from "./adapters/types.ts";

export function envFlag(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

export function adaptersFromEnv(
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch = fetch,
): ChannelAdapters {
  const dryRun = envFlag(env.COMMS_DRY_RUN) || envFlag(env.NOTIFY_DRY_RUN);
  if (dryRun) return createDryRunAdapters();
  return {
    push: createApnsAdapter({ credentials: credentialsFromEnv(env), dryRun: false, fetchImpl }),
    sms: createTwilioAdapter({
      credentials: twilioCredentialsFromEnv(env),
      dryRun: false,
      fetchImpl,
      statusCallbackUrl: env.COMMS_TWILIO_STATUS_URL?.trim() || null,
    }),
    email: createResendAdapter({ credentials: resendCredentialsFromEnv(env), dryRun: false, fetchImpl }),
  };
}

export function commsEngineEnabled(value: unknown): boolean {
  if (value === true) return true;
  if (!value || typeof value !== "object") return false;
  return (value as { enabled?: unknown }).enabled === true;
}
