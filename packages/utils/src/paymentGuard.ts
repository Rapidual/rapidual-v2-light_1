/**
 * Payment Guard abuse, velocity, and recovery decisions.
 * No Deno or Node imports. The switch stays off unless enabled is true.
 */

export type GuardCode = "promo_velocity" | "card_failure_velocity" | "duplicate_order";

export type RecoveryAction = "none" | "complete_authentication" | "use_another_card" | "wait" | "retry";

export interface PaymentGuardSettings {
  enabled: boolean;
  promoAttempts: number;
  promoWindowMinutes: number;
  cardFailures: number;
  cardWindowMinutes: number;
  duplicateSeconds: number;
  staleHoldMinutes: number;
}

export const DEFAULT_GUARD: PaymentGuardSettings = {
  enabled: false,
  promoAttempts: 5,
  promoWindowMinutes: 60,
  cardFailures: 5,
  cardWindowMinutes: 60,
  duplicateSeconds: 20,
  staleHoldMinutes: 30,
};

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}

export function readPaymentGuard(value: unknown): PaymentGuardSettings {
  if (!value || typeof value !== "object") return { ...DEFAULT_GUARD };
  const row = value as Record<string, unknown>;
  return {
    enabled: row.enabled === true,
    promoAttempts: positiveInt(row.promo_attempts, DEFAULT_GUARD.promoAttempts),
    promoWindowMinutes: positiveInt(row.promo_window_minutes, DEFAULT_GUARD.promoWindowMinutes),
    cardFailures: positiveInt(row.card_failures, DEFAULT_GUARD.cardFailures),
    cardWindowMinutes: positiveInt(row.card_window_minutes, DEFAULT_GUARD.cardWindowMinutes),
    duplicateSeconds: positiveInt(row.duplicate_seconds, DEFAULT_GUARD.duplicateSeconds),
    staleHoldMinutes: positiveInt(row.stale_hold_minutes, DEFAULT_GUARD.staleHoldMinutes),
  };
}

/** Count already includes the attempt being judged. The limit itself is allowed. */
export function overLimit(count: number, limit: number): boolean {
  return Number.isInteger(count) && Number.isInteger(limit) && count > limit;
}

export function guardMessage(code: GuardCode): string {
  if (code === "promo_velocity") return "That promo was tried too many times. Wait and try again.";
  if (code === "card_failure_velocity") return "That card failed too many times. Wait and try again.";
  return "That order was just placed. Wait a moment and try again.";
}

/**
 * What the caller should do after a card check.
 * requires_capture and succeeded need nothing more.
 */
export function recoveryFor(status: string, errorCode?: string | null): { code: string; recover: RecoveryAction; retryable: boolean } {
  if (status === "requires_capture" || status === "succeeded") {
    return { code: "ok", recover: "none", retryable: false };
  }
  if (status === "requires_action" || errorCode === "authentication_required") {
    return { code: "authentication_required", recover: "complete_authentication", retryable: true };
  }
  if (status === "processing") {
    return { code: "processing", recover: "wait", retryable: true };
  }
  if (status === "requires_payment_method" || errorCode === "card_declined" || errorCode === "insufficient_funds") {
    return { code: errorCode === "insufficient_funds" ? "insufficient_funds" : "card_declined", recover: "use_another_card", retryable: true };
  }
  if (status === "canceled") {
    return { code: "canceled", recover: "retry", retryable: true };
  }
  return { code: "no_hold", recover: "retry", retryable: true };
}

/** A hold may be released only while Stripe is still holding or waiting on the card. */
export function staleHoldAction(status: string): "cancel" | "already_closed" | "leave" {
  if (status === "canceled") return "already_closed";
  if (status === "requires_capture" || status === "requires_action" || status === "requires_confirmation" || status === "requires_payment_method" || status === "processing") {
    return "cancel";
  }
  return "leave";
}
