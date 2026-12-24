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
const NO_EMAIL = new Set(["email_address_not_authorized", "unexpected_failure", "hook_timeout", "hook_timeout_after_retry"]);
const NOT_SENT = "We can't send email right now. Call us and we'll get you in.";

/** True when the way forward is a phone call: our email is down, not their typing. */
export function needsACall(e: unknown): boolean {
  const { code, message } = (typeof e === "object" && e !== null ? e : {}) as { code?: unknown; message?: unknown };
  return (typeof code === "string" && NO_EMAIL.has(code)) || (typeof message === "string" && /error sending .*email|smtp/i.test(message));
}

export function authProblem(e: unknown, fallback = "That didn't work. Try again."): string {
  const { code, name, message, status } = (typeof e === "object" && e !== null ? e : {}) as { code?: unknown; name?: unknown; message?: unknown; status?: unknown };
  if (typeof code === "string" && SAYS[code]) return SAYS[code];
  if (needsACall(e)) return NOT_SENT;
  // The server answered, but it's struggling. They aren't offline.
  if (name === "AuthRetryableFetchError" && typeof status === "number" && status >= 500) return "We're having trouble on our side. Try again in a minute.";
  if (name === "AuthRetryableFetchError" || (typeof message === "string" && /network|failed to fetch|timed? ?out/i.test(message))) return "You're offline. Try again when you're connected.";
  return fallback;
}

export const isEmail = (typed: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(typed.trim());
export const MIN_PASSWORD = 8;
