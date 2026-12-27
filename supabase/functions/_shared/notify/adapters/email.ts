import type { EmailAdapter, EmailPayload, SendResult } from "../types.ts";

export const RESEND_URL = "https://api.resend.com/emails";
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const recorded: EmailPayload[] = [];

/** Test and CI adapter. Records the letter and never talks to Resend or SMTP. */
export class DryRunEmailAdapter implements EmailAdapter {
  readonly name = "email-dry-run";
  readonly sent: EmailPayload[] = [];

  send(payload: EmailPayload): Promise<SendResult> {
    this.sent.push(payload);
    recorded.push(payload);
    return Promise.resolve({ ok: true, dryRun: true, provider: this.name, detail: null });
  }
}

export function dryRunEmails(): readonly EmailPayload[] {
  return recorded;
}

export function resetDryRunEmails(): void {
  recorded.length = 0;
}

/** Same Resend POST email-problem-report already uses. The key stays in the function env. */
export class ResendEmailAdapter implements EmailAdapter {
  readonly name = "resend";
  constructor(
    private readonly apiKey: string,
    private readonly sendFetch: FetchLike,
  ) {}

  async send(payload: EmailPayload): Promise<SendResult> {
    try {
      const response = await this.sendFetch(RESEND_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "User-Agent": "rapidual-notify",
          "Idempotency-Key": payload.idempotencyKey,
        },
        body: JSON.stringify({
          from: payload.from,
          to: [payload.to],
          subject: payload.subject,
          text: payload.text,
          ...(payload.replyTo ? { reply_to: payload.replyTo } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      await response.body?.cancel();
      if (!response.ok) return { ok: false, dryRun: false, provider: this.name, detail: `email provider returned ${response.status}` };
      return { ok: true, dryRun: false, provider: this.name, detail: null };
    } catch (error) {
      const detail = error instanceof DOMException && error.name === "TimeoutError" ? "email provider timed out" : "email provider could not be reached";
      return { ok: false, dryRun: false, provider: this.name, detail };
    }
  }
}

export interface SmtpConfig {
  host: string;
  port: number;
  user: string | null;
  pass: string | null;
  starttls: boolean;
}

export function readSmtpConfig(env: (name: string) => string | undefined): SmtpConfig | null {
  const host = env("SMTP_HOST")?.trim();
  if (!host) return null;
  const port = Number(env("SMTP_PORT") ?? "587");
  if (!Number.isInteger(port) || port <= 0) return null;
  return {
    host,
    port,
    user: env("SMTP_USER")?.trim() || null,
    pass: env("SMTP_PASS")?.trim() || null,
    starttls: env("SMTP_STARTTLS") !== "false",
  };
}

/**
 * SMTP over Deno TLS. Tests never construct this: they keep the dry-run adapter.
 * The live class talks SMTP only when SMTP_HOST is set and dry-run is off.
 */
export class SmtpEmailAdapter implements EmailAdapter {
  readonly name = "smtp";
  constructor(
    private readonly config: SmtpConfig,
    private readonly deliver: (config: SmtpConfig, payload: EmailPayload) => Promise<void>,
  ) {}

  async send(payload: EmailPayload): Promise<SendResult> {
    try {
      await this.deliver(this.config, payload);
      return { ok: true, dryRun: false, provider: this.name, detail: null };
    } catch {
      return { ok: false, dryRun: false, provider: this.name, detail: "smtp could not be reached" };
    }
  }
}
