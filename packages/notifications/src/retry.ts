import type { FailureClass } from "./types.ts";

export const MAX_ATTEMPTS = 5;
export const BACKOFF_BASE_MS = 60_000;
export const BACKOFF_CAP_MS = 16 * 60_000;

/** attemptCount is the number of tries already made, including the one that just failed. */
export function backoffMs(attemptCount: number): number {
  const exp = Math.max(0, attemptCount - 1);
  return Math.min(BACKOFF_BASE_MS * 2 ** exp, BACKOFF_CAP_MS);
}

export function nextRetryAt(now: Date, attemptCount: number): Date {
  return new Date(now.getTime() + backoffMs(attemptCount));
}

const PERMANENT_CODES = new Set([
  "Unregistered",
  "BadDeviceToken",
  "DeviceTokenNotForTopic",
  "invalid_token",
  "unsubscribed",
  "21610",
  "21211",
  "bounced",
  "email.bounced",
  "email.complained",
  "missing_destination",
  "channel_disabled",
]);

export function classifyFailure(errorCode: string | null | undefined, httpStatus?: number | null): FailureClass {
  const code = (errorCode ?? "").trim();
  if (PERMANENT_CODES.has(code)) return "permanent";
  if (httpStatus === 400 || httpStatus === 404 || httpStatus === 410 || httpStatus === 413) return "permanent";
  return "transient";
}

export function shouldDeadLetter(attemptCount: number, failureClass: FailureClass): boolean {
  return failureClass === "permanent" || attemptCount >= MAX_ATTEMPTS;
}

export function deactivatesApnsToken(errorCode: string | null | undefined): boolean {
  return errorCode === "Unregistered" || errorCode === "BadDeviceToken";
}
