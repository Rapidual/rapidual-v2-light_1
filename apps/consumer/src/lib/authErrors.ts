import { OFFLINE, TOO_SLOW, tookTooLong } from "@/lib/saidWhy";

/** What went wrong signing in or up, in words. The server's own text never shows. */
const SAYS: Record<string, string> = {
  invalid_credentials: "That email and password don't match. Try again, or reset your password.",
  user_already_exists: "You already have an account with that email. Log in instead.",
  email_exists: "You already have an account with that email. Log in instead.",
  weak_password: "That password is too easy to guess. Try a longer one.",
  email_address_invalid: "Check the email address.",
  validation_failed: "Check the email address.",
  email_not_confirmed: "Open the link in the email we sent you, then log in.",
  over_email_send_rate_limit: "We just sent one. Wait a minute, then try again.",
  over_request_rate_limit: "That's a lot of tries. Wait a few minutes, then try again.",
  otp_expired: "That code is wrong or too old. Check it, or send a new one.",
  same_password: "That's your old password. Choose a new one.",
  signup_disabled: "We aren't taking new accounts right now.",
};

/** Codes that mean our email didn't go out. Trying again won't fix it, so they need a person. */
const NO_EMAIL = new Set(["email_address_not_authorized", "unexpected_failure"]);
const NOT_SENT = "We can't send email right now. Call us and we'll get you in.";

/**
 * For a call that sends an email. True when the way forward is a phone call: our email is
 * down, not their typing. With no email service, Supabase answers 500, and its library
 * keeps only the number.
 */
export function needsACall(e: unknown): boolean {
  const { code, status } = (typeof e === "object" && e !== null ? e : {}) as { code?: unknown; status?: unknown };
  return (typeof code === "string" && NO_EMAIL.has(code)) || status === 500;
}

/** The same, for a call that sends an email. */
export const emailProblem = (e: unknown, fallback: string): string => (needsACall(e) ? NOT_SENT : authProblem(e, fallback));

export function authProblem(e: unknown, fallback = "That didn't work. Try again."): string {
  const { code, name, message, status } = (typeof e === "object" && e !== null ? e : {}) as { code?: unknown; name?: unknown; message?: unknown; status?: unknown };
  if (typeof code === "string" && SAYS[code]) return SAYS[code];
  // The server answered, but it's struggling. They aren't offline.
  if (name === "AuthRetryableFetchError" && typeof status === "number" && status >= 500) return "We're having trouble on our side. Try again in a minute.";
  if (tookTooLong(message)) return TOO_SLOW;
  if (name === "AuthRetryableFetchError" || (typeof message === "string" && /network|failed to fetch/i.test(message))) return OFFLINE;
  return fallback;
}

export const isEmail = (typed: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(typed.trim());
export const MIN_PASSWORD = 8;
