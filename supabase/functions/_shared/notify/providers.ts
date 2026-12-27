import { DryRunApnsAdapter, LiveApnsAdapter, readApnsKey, type FetchLike as ApnsFetch } from "./adapters/apns.ts";
import { DryRunEmailAdapter, readSmtpConfig, ResendEmailAdapter, SmtpEmailAdapter, type FetchLike as EmailFetch } from "./adapters/email.ts";
import type { EmailAdapter, PushAdapter } from "./types.ts";

export interface ProviderEnv {
  get(name: string): string | undefined;
}

function dryRunForced(env: ProviderEnv): boolean {
  const value = env.get("NOTIFY_DRY_RUN")?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

/**
 * Dry-run when CI asks for it, or when the live key is missing.
 * Setting the real APNs .p8 or the email key later needs no code change.
 */
export function selectPushAdapter(env: ProviderEnv, sendFetch: ApnsFetch, now: () => Date): PushAdapter {
  if (dryRunForced(env)) return new DryRunApnsAdapter();
  const key = readApnsKey((name) => env.get(name));
  if (!key) return new DryRunApnsAdapter();
  return new LiveApnsAdapter(key, sendFetch, now);
}

export function selectEmailAdapter(
  env: ProviderEnv,
  sendFetch: EmailFetch,
  smtpDeliver?: (config: import("./adapters/email.ts").SmtpConfig, payload: import("./types.ts").EmailPayload) => Promise<void>,
): EmailAdapter {
  if (dryRunForced(env)) return new DryRunEmailAdapter();
  const resend = env.get("RESEND_API_KEY")?.trim();
  if (resend) return new ResendEmailAdapter(resend, sendFetch);
  const smtp = readSmtpConfig((name) => env.get(name));
  if (smtp && smtpDeliver) return new SmtpEmailAdapter(smtp, smtpDeliver);
  return new DryRunEmailAdapter();
}

export function emailFromAddress(env: ProviderEnv): string | null {
  return env.get("NOTIFY_EMAIL_FROM")?.trim() || env.get("REPORT_EMAIL_FROM")?.trim() || env.get("SMTP_FROM")?.trim() || null;
}

export function escalateAddress(env: ProviderEnv): string | null {
  return env.get("NOTIFY_ESCALATE_TO")?.trim() || env.get("REPORT_EMAIL_TO")?.trim() || null;
}
