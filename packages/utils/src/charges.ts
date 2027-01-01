/**
 * Pure charge decisions shared by the edge functions and unit tests.
 * No Stripe SDK and no I/O, so a retry plan can be tested without a card.
 */
import { countedBagsPush, dayLabel, laundryReturnLabel, paymentNeededPush } from "@rapidual/shared";
import { laundryChargeIdempotencyKey } from "./idempotency.ts";
import {
  createIntentForClaim,
  isLaundryAuthenticationFailure,
  LAUNDRY_AUTHENTICATION_FAILURE,
  laundryConfirmIdempotencyKey,
} from "./laundryLedger.ts";

export { isLaundryAuthenticationFailure, LAUNDRY_AUTHENTICATION_FAILURE };

export { laundryChargeIdempotencyKey };

export const TIP_MIN_CENTS = 50;
export const TIP_MAX_CENTS = 20_000;

export type TipValidation =
  | { ok: true; action: "skip" }
  | { ok: true; action: "charge"; cents: number }
  | { ok: false; message: string };

/** Accept only an integer number of cents. Strings are not coerced. Zero skips the charge. */
export function validateTip(cents: unknown): TipValidation {
  if (cents === 0) return { ok: true, action: "skip" };
  if (typeof cents !== "number" || !Number.isInteger(cents) || cents < TIP_MIN_CENTS || cents > TIP_MAX_CENTS) {
    return { ok: false, message: "Invalid tip" };
  }
  return { ok: true, action: "charge", cents };
}

export type TipStatus = "none" | "pending" | "charged" | "failed";

/** Driver earnings count a tip only after it is charged. Failed is not pending. */
export function chargedTipCents(status: TipStatus, tipCents: number): number {
  return status === "charged" && tipCents > 0 ? tipCents : 0;
}

export function isTipPending(status: TipStatus): boolean {
  return status === "pending";
}

/** One Stripe create per order and amount. A retry returns the same PaymentIntent. */
export function tipIdempotencyKey(orderId: string, tipCents: number): string {
  return `tip-${orderId}-${tipCents}`;
}

/** How many canceled payments one tip amount may step past. */
const TIP_REPLAY_LIMIT = 5;

/**
 * Creates the tip payment, or returns the open one for the same key.
 *
 * Stripe replays the first answer for an idempotency key for at least a day.
 * A customer who goes $5, $8, then $5 again would get back the $5 payment that
 * was canceled for the $8 one, and every try would read as a declined card. A
 * canceled payment can never charge, so stepping to the next key is safe. The
 * next key comes from the canceled id, so a retry walks the same steps and
 * lands on the same payment.
 */
export async function createUsableTipIntent<T extends { id: string; status: string }>(
  key: string,
  io: { create: (idempotencyKey: string) => Promise<T>; retrieve: (id: string) => Promise<T | null> },
): Promise<T | null> {
  let next = key;
  for (let step = 0; step < TIP_REPLAY_LIMIT; step += 1) {
    const created = await io.create(next);
    // The replayed body has the status from the first day, so ask again.
    const current = await io.retrieve(created.id);
    if (!current) return null;
    if (current.status !== "canceled") return current;
    next = `${key}-after-${current.id}`;
  }
  return null;
}

export interface TipIntentView {
  id: string;
  status: string;
  amount: number;
  clientSecret: string | null;
}

export type TipPlan =
  | { action: "invalid"; message: string }
  | { action: "not_delivered"; message: string }
  | { action: "unpaid"; message: string }
  | { action: "no_card"; message: string }
  | { action: "already_tipped"; amountCents: number; paymentIntentId: string | null }
  | { action: "pending"; amountCents: number; paymentIntentId: string }
  | { action: "authenticate"; amountCents: number; paymentIntentId: string; clientSecret: string | null }
  | { action: "confirm_existing"; paymentIntentId: string }
  | { action: "create"; idempotencyKey: string; cancelPaymentIntentId: string | null };

const TIP_CANCELABLE = new Set([
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
  "requires_capture",
]);

/**
 * Decide the next tip charge without creating a second PaymentIntent.
 * A succeeded intent is final even when the requested amount differs.
 * An open intent for a different amount is cancelled before a new one is created.
 */
export function planTipCharge(input: {
  orderId: string;
  requestedCents: number;
  stage: string;
  paid: boolean;
  tipCents: number;
  paymentMethodId: string | null;
  existing: TipIntentView | null;
}): TipPlan {
  const valid = validateTip(input.requestedCents);
  if (!valid.ok || valid.action !== "charge") return { action: "invalid", message: "Invalid tip" };
  if (input.stage !== "delivered") return { action: "not_delivered", message: "Order is not delivered" };
  if (!input.paid) return { action: "unpaid", message: "Order is not paid" };
  if (!input.paymentMethodId) return { action: "no_card", message: "No saved card" };

  if (input.tipCents >= TIP_MIN_CENTS) {
    return {
      action: "already_tipped",
      amountCents: input.tipCents,
      paymentIntentId: input.existing?.id ?? null,
    };
  }

  const existing = input.existing;
  if (existing?.status === "succeeded") {
    return { action: "already_tipped", amountCents: existing.amount, paymentIntentId: existing.id };
  }
  if (existing?.status === "processing") {
    return { action: "pending", amountCents: existing.amount, paymentIntentId: existing.id };
  }
  if (existing && existing.status === "requires_action" && existing.amount === input.requestedCents) {
    return {
      action: "authenticate",
      amountCents: existing.amount,
      paymentIntentId: existing.id,
      clientSecret: existing.clientSecret,
    };
  }
  if (existing && TIP_CANCELABLE.has(existing.status) && existing.amount === input.requestedCents && existing.status !== "requires_action") {
    return { action: "confirm_existing", paymentIntentId: existing.id };
  }

  const cancelPaymentIntentId = existing && TIP_CANCELABLE.has(existing.status) ? existing.id : null;
  return {
    action: "create",
    idempotencyKey: tipIdempotencyKey(input.orderId, input.requestedCents),
    cancelPaymentIntentId,
  };
}

export interface StripeErrorView {
  type?: string;
  code?: string;
  declineCode?: string;
  statusCode?: number;
  paymentIntentStatus?: string;
}

export function classifyStripeTipError(err: StripeErrorView): "authentication_required" | "declined" | "network" {
  if (
    err.code === "authentication_required" ||
    err.declineCode === "authentication_required" ||
    err.paymentIntentStatus === "requires_action"
  ) {
    return "authentication_required";
  }
  if (
    err.type === "StripeConnectionError" ||
    err.code === "api_connection_error" ||
    (err.type === "StripeAPIError" && (err.statusCode == null || err.statusCode >= 500))
  ) {
    return "network";
  }
  if (err.paymentIntentStatus === "requires_payment_method" || err.type === "StripeCardError" || err.code === "card_declined") {
    return "declined";
  }
  return "network";
}

export type TipClientCode =
  | "declined"
  | "authentication_required"
  | "network"
  | "no_card"
  | "not_delivered"
  | "unpaid"
  | "invalid"
  | "in_progress"
  | "already_charged";

export function tipFailureCopy(code: TipClientCode): { title: string; message: string } {
  switch (code) {
    case "declined":
      return { title: "Card declined", message: "Your card was declined. The tip was not charged." };
    case "authentication_required":
      return {
        title: "Verification needed",
        message: "Your bank needs to verify this card. The tip was not charged.",
      };
    case "network":
      return {
        title: "Connection problem",
        message: "We couldn't confirm your tip. Check this order's receipt before you try again.",
      };
    case "no_card":
      return { title: "No saved card", message: "This order has no saved card. The tip was not charged." };
    case "not_delivered":
      return {
        title: "Not delivered yet",
        message: "You can tip after this order is delivered. The tip was not charged.",
      };
    case "unpaid":
      return {
        title: "Not charged yet",
        message: "This order has not been charged yet. The tip was not charged.",
      };
    case "in_progress":
      return {
        title: "Tip in progress",
        message: "A tip is already in progress for this order. The new amount was not charged.",
      };
    case "invalid":
      return { title: "Tip not charged", message: "That tip amount cannot be charged." };
    case "already_charged":
      return {
        title: "Tip already sent",
        message: "A tip was already charged for this order. You were not charged again.",
      };
  }
}

export interface BagIntentView {
  id: string;
  status: string;
  amount: number;
  errorCode?: string | null;
  lastErrorCode?: string | null;
  clientSecret?: string | null;
}

/** A saved card must not clear payment_needed, a live 3DS hold, or a refund. */
export function cardSaveKeepsPaymentStatus(status: string): boolean {
  return status === "payment_needed"
    || status === "authentication_required"
    || status === "paid"
    || status === "charged"
    || status === "partially_refunded"
    || status === "refunded";
}

/**
 * Only the customer who owns the order receives clientSecret.
 * A missing secret for that caller is not a hold response.
 */
export function laundryRetryAuthenticationBody(input: {
  ownsOrder: boolean;
  paymentIntentId: string;
  clientSecret: string | null;
}): { ok: true; code: "authentication_required"; paymentIntentId: string; message: string; clientSecret?: string } | null {
  const body: { ok: true; code: "authentication_required"; paymentIntentId: string; message: string; clientSecret?: string } = {
    ok: true,
    code: "authentication_required",
    paymentIntentId: input.paymentIntentId,
    message: "The bank needs to verify this card.",
  };
  if (!input.ownsOrder) return body;
  if (!input.clientSecret) return null;
  return { ...body, clientSecret: input.clientSecret };
}

/** WashHQ and the driver app count bags. They do not receive a client secret. */
export function bagCountAuthenticationBody(input: {
  paymentIntentId: string;
  countSaved: boolean;
  amountCents?: number;
  bagCount?: number;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    ok: false,
    code: "authentication_required",
    countSaved: input.countSaved,
    paymentIntentId: input.paymentIntentId,
    message: "Count saved. The bank needs to verify the card. Bags can still be returned.",
  };
  if (typeof input.amountCents === "number") body.amountCents = input.amountCents;
  if (typeof input.bagCount === "number") body.bagCount = input.bagCount;
  return body;
}

/**
 * Strict flag. Only the exact string true turns holds on for everyone.
 * false is the kill switch. Unset and empty defer to the allowlist.
 * Any other value, including 1, on, and yes, is invalid.
 */
export type Laundry3dsFlag = "everyone" | "kill" | "allowlist" | "invalid";

export function parseLaundry3dsFlag(value: string | null | undefined): Laundry3dsFlag {
  if (value == null) return "allowlist";
  const raw = value.trim();
  if (raw === "") return "allowlist";
  if (raw === "true") return "everyone";
  if (raw === "false") return "kill";
  return "invalid";
}

export function laundry3dsHoldsEnabled(value: string | null | undefined): boolean {
  return parseLaundry3dsFlag(value) === "everyone";
}

const LAUNDRY_USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type Laundry3dsHoldDecision = {
  enabled: boolean;
  malformed: boolean;
  flagInvalid: boolean;
  reason?: string;
};

/** Empty tokens from a trailing or doubled comma are ignored. A non-UUID fails closed. */
export function parseLaundry3dsAllowlist(value: string | null | undefined): { ok: true; ids: Set<string> } | { ok: false } {
  const ids = new Set<string>();
  for (const part of (value ?? "").split(",")) {
    const id = part.trim().toLowerCase();
    if (id === "") continue;
    if (!LAUNDRY_USER_ID.test(id)) return { ok: false };
    ids.add(id);
  }
  return { ok: true, ids };
}

/**
 * true: on for everyone. false: off for everyone, including the allowlist.
 * Unset or empty: allowlist only. Any other flag: off for everyone.
 * A non-UUID allowlist token is off for everyone even when the flag is true.
 */
export function laundry3dsHoldsForCustomer(input: {
  flag: string | null | undefined;
  allowlist: string | null | undefined;
  customerId: string | null | undefined;
}): Laundry3dsHoldDecision {
  const list = parseLaundry3dsAllowlist(input.allowlist);
  if (!list.ok) {
    return {
      enabled: false,
      malformed: true,
      flagInvalid: false,
      reason: "LAUNDRY_3DS_HOLDS_ALLOWLIST has a value that is not a user id",
    };
  }
  const flag = parseLaundry3dsFlag(input.flag);
  if (flag === "invalid") {
    return {
      enabled: false,
      malformed: false,
      flagInvalid: true,
      reason: "LAUNDRY_3DS_HOLDS_ENABLED must be true, false, or unset",
    };
  }
  if (flag === "kill") return { enabled: false, malformed: false, flagInvalid: false };
  if (flag === "everyone") return { enabled: true, malformed: false, flagInvalid: false };
  const customerId = (input.customerId ?? "").trim().toLowerCase();
  if (!LAUNDRY_USER_ID.test(customerId)) return { enabled: false, malformed: false, flagInvalid: false };
  return { enabled: list.ids.has(customerId), malformed: false, flagInvalid: false };
}

function intentErrorCode(existing: BagIntentView): string | null {
  return existing.errorCode ?? existing.lastErrorCode ?? null;
}

/** One Stripe idempotency key per lease claim. A new claim after the lease expires uses a new nonce. */
export function laundry3dsConfirmIdempotencyKey(paymentIntentId: string, claimNonce: string): string {
  return `laundry-3ds-confirm:${paymentIntentId}:${claimNonce}`;
}

export function laundry3dsNextActionUsable(nextAction: string | null | undefined): boolean {
  return typeof nextAction === "string" && nextAction.length > 0;
}

/**
 * Owner retry of a 3DS hold. Off-session declines sit in requires_payment_method
 * with no next_action, so the same PaymentIntent is confirmed on-session.
 * Already succeeded or processing finishes that PI. Nothing here creates one.
 */
export function shouldReconfirmLaundry3ds(input: {
  holdsEnabled: boolean;
  ownsOrder: boolean;
  status: string;
  errorCode?: string | null;
  holdExpired?: boolean;
}): boolean {
  if (isLaundryAuthenticationFailure(input)) return false;
  if (!input.holdsEnabled || !input.ownsOrder || input.holdExpired === true) return false;
  if (input.status === "requires_action") return true;
  return input.status === "requires_payment_method" && input.errorCode === "authentication_required";
}

export type Laundry3dsResume =
  | { action: "authentication_required"; paymentIntentId: string; clientSecret: string; idempotencyKey: string | null }
  | { action: "authentication_failed"; paymentIntentId: string; errorCode: typeof LAUNDRY_AUTHENTICATION_FAILURE }
  | { action: "finish"; paymentIntentId: string; status: "succeeded" | "processing" }
  | { action: "not_ready"; paymentIntentId: string }
  | { action: "in_progress"; paymentIntentId: string };

export interface FreshLaundryIntent {
  status: string;
  errorCode: string | null;
  clientSecret: string | null;
  nextAction: string | null;
}

export async function resumeOwnerLaundry3ds(input: {
  holdsEnabled: boolean;
  ownsOrder: boolean;
  holdExpired?: boolean;
  paymentIntentId: string;
  paymentMethodId: string;
  /** Reads the PaymentIntent immediately before any confirm. */
  retrieve: () => Promise<FreshLaundryIntent>;
  /** A new nonce when this call won the lease. Null when another retry holds it. */
  claim: () => Promise<string | null>;
  confirm: (args: {
    paymentIntentId: string;
    idempotencyKey: string;
    paymentMethodId: string;
  }) => Promise<{ status: string; clientSecret: string | null; errorCode?: string | null }>;
}): Promise<Laundry3dsResume> {
  const current = await input.retrieve();
  if (isLaundryAuthenticationFailure(current)) {
    return {
      action: "authentication_failed",
      paymentIntentId: input.paymentIntentId,
      errorCode: LAUNDRY_AUTHENTICATION_FAILURE,
    };
  }
  if (current.status === "succeeded" || current.status === "processing") {
    return { action: "finish", paymentIntentId: input.paymentIntentId, status: current.status };
  }
  if (
    current.status === "requires_action"
    && laundry3dsNextActionUsable(current.nextAction)
    && current.clientSecret
  ) {
    return {
      action: "authentication_required",
      paymentIntentId: input.paymentIntentId,
      clientSecret: current.clientSecret,
      idempotencyKey: null,
    };
  }
  const needsConfirm = input.holdsEnabled && input.ownsOrder && input.holdExpired !== true
    && current.status === "requires_payment_method"
    && current.errorCode === "authentication_required";
  if (!needsConfirm) {
    return { action: "not_ready", paymentIntentId: input.paymentIntentId };
  }
  const claimNonce = await input.claim();
  if (!claimNonce) {
    return { action: "in_progress", paymentIntentId: input.paymentIntentId };
  }
  const idempotencyKey = laundry3dsConfirmIdempotencyKey(input.paymentIntentId, claimNonce);
  const confirmed = await input.confirm({
    paymentIntentId: input.paymentIntentId,
    idempotencyKey,
    paymentMethodId: input.paymentMethodId,
  });
  if (confirmed.status === "succeeded" || confirmed.status === "processing") {
    return { action: "finish", paymentIntentId: input.paymentIntentId, status: confirmed.status };
  }
  if (isLaundryAuthenticationFailure({ status: confirmed.status, errorCode: confirmed.errorCode })) {
    return {
      action: "authentication_failed",
      paymentIntentId: input.paymentIntentId,
      errorCode: LAUNDRY_AUTHENTICATION_FAILURE,
    };
  }
  if (confirmed.status === "requires_action" && confirmed.clientSecret) {
    return {
      action: "authentication_required",
      paymentIntentId: input.paymentIntentId,
      clientSecret: confirmed.clientSecret,
      idempotencyKey,
    };
  }
  return { action: "not_ready", paymentIntentId: input.paymentIntentId };
}

/** A live 3DS hold. The PaymentIntent stays; a retry must not create another one. */
export function openLaundryAuthentication(input: {
  holdsEnabled: boolean;
  status: string;
  errorCode?: string | null;
  holdExpired?: boolean;
}): boolean {
  if (isLaundryAuthenticationFailure(input)) return false;
  if (!input.holdsEnabled || input.holdExpired === true) return false;
  return input.status === "requires_action" || input.errorCode === "authentication_required";
}

/** Stripe's client_secret is returned to the app and is not stored on the order. */
export function readPaymentIntentSnapshot(pi: {
  id: string;
  status: string;
  amount: number;
  client_secret?: string | null;
  last_payment_error?: { code?: string | null } | null;
}): { id: string; status: string; amount: number; clientSecret: string | null; lastErrorCode: string | null } {
  const secret = pi.client_secret;
  return {
    id: pi.id,
    status: pi.status,
    amount: pi.amount,
    clientSecret: typeof secret === "string" && secret.length > 0 ? secret : null,
    lastErrorCode: pi.last_payment_error?.code ?? null,
  };
}

export type BagChargePlan =
  | { action: "already_charged"; amountCents: number; paymentIntentId: string | null }
  | { action: "pending"; amountCents: number; paymentIntentId: string }
  | { action: "reject_recount"; message: string }
  | { action: "authenticate"; paymentIntentId: string }
  | { action: "confirm_existing"; paymentIntentId: string }
  | { action: "create"; idempotencyKey: string; cancelPaymentIntentId: string | null };

const BAG_OPEN = new Set([
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
  "requires_capture",
]);

/**
 * Reuse an open PaymentIntent when the amount still matches.
 * A recount cancels that open intent before creating the replacement.
 * A succeeded intent is never replaced here.
 */
export function planBagCharge(input: {
  orderId: string;
  bagCount: number;
  amountCents: number;
  promoCode: string | null;
  paymentMethodId: string;
  /** Stored on the order so a retry uses the same Stripe key as the first attempt. */
  rush: boolean;
  storedBagCount: number | null;
  paid: boolean;
  existing: BagIntentView | null;
  /** When false, a 3DS PaymentIntent is declined into payment_needed and may be canceled. */
  holdsEnabled?: boolean;
}): BagChargePlan {
  const key = laundryChargeIdempotencyKey({
    orderId: input.orderId,
    bagCount: input.bagCount,
    rush: input.rush,
    promoCode: input.promoCode,
    paymentMethodId: input.paymentMethodId,
  });
  if (input.paid) {
    return { action: "already_charged", amountCents: input.amountCents, paymentIntentId: input.existing?.id ?? null };
  }
  const existing = input.existing;
  if (!existing) return { action: "create", idempotencyKey: key, cancelPaymentIntentId: null };
  if (existing.status === "succeeded") {
    if (input.storedBagCount != null && input.storedBagCount !== input.bagCount) {
      return {
        action: "reject_recount",
        message: `Already charged for ${input.storedBagCount} bags. Refund that payment in Stripe before recounting.`,
      };
    }
    return { action: "already_charged", amountCents: existing.amount, paymentIntentId: existing.id };
  }
  if (existing.status === "processing") {
    return { action: "pending", amountCents: existing.amount, paymentIntentId: existing.id };
  }
  if (
    input.holdsEnabled === true
    && (existing.status === "requires_action" || intentErrorCode(existing) === "authentication_required")
  ) {
    return { action: "authenticate", paymentIntentId: existing.id };
  }
  if (BAG_OPEN.has(existing.status) && existing.amount === input.amountCents) {
    return { action: "confirm_existing", paymentIntentId: existing.id };
  }
  if (BAG_OPEN.has(existing.status)) {
    return { action: "create", idempotencyKey: key, cancelPaymentIntentId: existing.id };
  }
  return { action: "create", idempotencyKey: key, cancelPaymentIntentId: null };
}

export function formatUsdFromCents(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${negative ? "-" : ""}$${dollars}.${rem.toString().padStart(2, "0")}`;
}

/** `Mon, Dec 28` from a database date. Empty when there is none, so the push skips it instead of guessing. */
function isoDateLabel(date: string | null): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  return dayLabel(date);
}

/** Customer copy for a verified laundry charge. The amount is the stored charge, not a new quote. */
export function countedChargeNotice(input: {
  bagCount: number;
  bookedBagCount: number | null;
  amountCents: number;
  brand: string;
  last4: string;
  scheduledFor: string;
  /** The return stop's real date, YYYY-MM-DD. Null leaves the date out. Undefined works it out from the pickup. */
  returnOn?: string | null;
}): { title: string; body: string } | null {
  return countedBagsPush({
    bagCount: input.bagCount,
    bookedBagCount: input.bookedBagCount,
    amount: formatUsdFromCents(input.amountCents),
    brand: input.brand,
    last4: input.last4,
    returnDate: input.returnOn === undefined ? laundryReturnLabel(input.scheduledFor) : isoDateLabel(input.returnOn),
  });
}

export async function notifyCountedCharge(
  input: {
    transitioned: boolean;
    userId: string;
    orderId: string;
    bagCount: number;
    bookedBagCount: number | null;
    amountCents: number;
    brand: string;
    last4: string;
    scheduledFor: string;
  },
  post: (payload: { userId: string; title: string; body: string; url?: string }) => Promise<unknown>,
): Promise<{ sent: boolean }> {
  if (!input.transitioned) return { sent: false };
  if (!Number.isInteger(input.amountCents) || input.amountCents < 0) return { sent: false };
  const notice = countedChargeNotice(input);
  if (!notice) return { sent: false };
  try {
    await post({
      userId: input.userId,
      title: notice.title,
      body: notice.body,
      url: `/orders/${input.orderId}`,
    });
    return { sent: true };
  } catch {
    return { sent: false };
  }
}

export const DEFAULT_RETRY_AFTER_HOURS = [1, 24, 72] as const;

export interface LaundryPaymentConfig {
  retryAfterHours: number[];
  blockBookingWhenUnpaid: boolean;
}

export const DEFAULT_LAUNDRY_PAYMENT: LaundryPaymentConfig = {
  retryAfterHours: [...DEFAULT_RETRY_AFTER_HOURS],
  blockBookingWhenUnpaid: true,
};

/** One settings document. Missing fields keep the defaults. */
export function parseLaundryPaymentConfig(raw: unknown): LaundryPaymentConfig {
  if (!raw || typeof raw !== "object") {
    return { retryAfterHours: [...DEFAULT_RETRY_AFTER_HOURS], blockBookingWhenUnpaid: true };
  }
  const row = raw as Record<string, unknown>;
  const hours = Array.isArray(row.retry_after_hours)
    ? row.retry_after_hours.filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0)
    : [];
  return {
    retryAfterHours: hours.length > 0 ? hours : [...DEFAULT_RETRY_AFTER_HOURS],
    blockBookingWhenUnpaid: typeof row.block_booking_when_unpaid === "boolean" ? row.block_booking_when_unpaid : true,
  };
}

export function unpaidChargeBlocksBooking(config: LaundryPaymentConfig, hasUnpaidCountedOrder: boolean): boolean {
  return config.blockBookingWhenUnpaid && hasUnpaidCountedOrder;
}

/** True when the next slot, counted from the first failure, has arrived. */
export function laundryRetryDue(input: {
  failedAtMs: number;
  nowMs: number;
  attemptsUsed: number;
  retryAfterHours: readonly number[];
}): boolean {
  const slot = input.retryAfterHours[input.attemptsUsed];
  if (slot == null || !Number.isFinite(input.failedAtMs) || !Number.isFinite(input.nowMs)) return false;
  return input.nowMs - input.failedAtMs >= slot * 60 * 60 * 1000;
}

export type LaundryRetryPlan =
  | BagChargePlan
  | { action: "needs_authentication"; paymentIntentId: string };

const RETRY_OPEN = new Set(["requires_payment_method", "requires_confirmation", "requires_action", "requires_capture"]);

/**
 * A released claim already canceled the previous PaymentIntent. Confirming
 * that id fails and looks like a new decline. Always create on the new
 * payment row instead. The edge function builds the real idempotency key
 * from the new payment id.
 */
export function planAfterReleasedClaim(plan: LaundryRetryPlan): BagChargePlan {
  if (plan.action === "create") return plan;
  return { action: "create", idempotencyKey: "released-claim", cancelPaymentIntentId: null };
}

export type SweepOutcome =
  | "succeeded"
  | "failed"
  | "canceled"
  | "authentication_required"
  | "expire_authentication"
  | "payment_needed"
  | "skip";

/**
 * What the sweeper may do with a retrieved PaymentIntent.
 * A 3DS error code wins over requires_payment_method. An unattempted intent
 * becomes payment_needed instead of staying in charging. Stripe's own
 * processing status is left alone. A 3DS hold past its window is expired.
 */
export function sweepPaymentIntent(input: {
  status: string;
  attempted: boolean;
  errorCode?: string | null;
  authenticationHoldExpired?: boolean;
  /** Unset means off: a 3DS intent is released to payment_needed instead of held. */
  holdsEnabled?: boolean;
}): SweepOutcome {
  if (isLaundryAuthenticationFailure(input)) return "failed";
  if (input.status === "succeeded") return "succeeded";
  if (input.status === "canceled") return "canceled";
  if (input.status === "processing") return "skip";
  if (input.holdsEnabled === true && (input.errorCode === "authentication_required" || input.status === "requires_action")) {
    return input.authenticationHoldExpired ? "expire_authentication" : "authentication_required";
  }
  if (input.status === "requires_payment_method" || input.status === "requires_confirmation") {
    return input.attempted ? "failed" : "payment_needed";
  }
  return "payment_needed";
}

/** The retry cron body. sweepStuck must survive parsing or every sweep tick is a 400. */
export type LaundryClientCode =
  | "payment_in_progress"
  | "previous_charge_open"
  | "payment_provider_unavailable";

const LAUNDRY_CLIENT_COPY: Record<LaundryClientCode, { message: string; retry_after: number }> = {
  payment_in_progress: {
    message: "A payment is already in progress. Try again in a moment.",
    retry_after: 30,
  },
  previous_charge_open: {
    message: "The previous charge is still open. Try again in a moment.",
    retry_after: 30,
  },
  payment_provider_unavailable: {
    message: "The card network is unavailable. Try again in a moment.",
    retry_after: 30,
  },
};

/** Stable body for the app when a retry cannot proceed. */
export function laundryClientHold(code: LaundryClientCode): {
  ok: false;
  code: LaundryClientCode;
  message: string;
  retry_after: number;
} {
  return { ok: false, code, ...LAUNDRY_CLIENT_COPY[code] };
}

export function stripeHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const row = error as { statusCode?: unknown; status?: unknown };
  if (typeof row.statusCode === "number") return row.statusCode;
  if (typeof row.status === "number") return row.status;
  return null;
}

/** Stripe 5xx and connection failures page. A failed bank step does not. */
export function stripeUnavailable(error: unknown): boolean {
  const status = stripeHttpStatus(error);
  return status != null && status >= 500;
}

/**
 * A PI that already failed 3DS is declined first. Only the customer's own
 * retry then confirms a new PaymentIntent on-session. A cron tick does not
 * open an off-session hold.
 */
export function confirmModeAfterAuthenticationFailure(input: {
  failedAuthentication: boolean;
  ownerRetry: boolean;
}): "on_session" | "off_session" | "decline_only" {
  if (!input.failedAuthentication) return "off_session";
  if (!input.ownerRetry) return "decline_only";
  return "on_session";
}

/** Customer copy for a 402. Stripe's own sentence stays in the server log. */
export function customerDeclineMessage(code: string | null | undefined): string {
  switch (code) {
    case "insufficient_funds":
      return "The card does not have enough funds. You can try another card.";
    case "expired_card":
      return "This card is expired. You can try another card.";
    case "incorrect_cvc":
      return "The card security code was not accepted. You can try another card.";
    case "stolen_card":
    case "lost_card":
      return "This card cannot be used. You can try another card.";
    default:
      return "The card was declined. You can try another card.";
  }
}

export function stripeDeclineCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const row = error as Record<string, unknown>;
  if (typeof row.code === "string") return row.code;
  const raw = row.raw;
  if (raw && typeof raw === "object" && typeof (raw as Record<string, unknown>).code === "string") {
    return (raw as Record<string, unknown>).code as string;
  }
  return null;
}

export function confirmFailureResult(error: unknown):
  | { kind: "unavailable"; stripeText: string }
  | { kind: "declined"; message: string; stripeText: string } {
  const stripeText = error instanceof Error ? error.message : "Card was declined";
  if (stripeUnavailable(error)) return { kind: "unavailable", stripeText };
  return { kind: "declined", message: customerDeclineMessage(stripeDeclineCode(error)), stripeText };
}

export interface LaundryStripeClient {
  paymentIntents: {
    create: (params: Record<string, unknown>, options: { idempotencyKey: string }) => Promise<{ id: string }>;
    confirm: (
      id: string,
      params: Record<string, unknown>,
      options: { idempotencyKey: string },
    ) => Promise<{ status: string; client_secret?: string | null }>;
    cancel: (id: string, params: Record<string, unknown>, options: { idempotencyKey: string }) => Promise<{ status: string }>;
  };
}

export type AuthenticationRetryResult = {
  status: number;
  body: Record<string, unknown>;
  attempted: boolean;
  intentId: string | null;
  paymentId: string | null;
  token: string | null;
};

/**
 * The on-session retry follows the order's recorded authentication failure.
 * A live auth-failed PaymentIntent is declined before that decision, so a
 * webhook that already cleared the PI and a retry that still sees it both
 * confirm one new on-session PaymentIntent.
 */
export async function runAuthenticationRetry(input: {
  stripe: LaundryStripeClient;
  ownerRetry: boolean;
  orderId: string;
  paymentMethodId: string;
  amountCents: number;
  customerId: string;
  userId: string;
  bagCount: number;
  live: { id: string; status: string; errorCode: string | null } | null;
  lastFailureReason: string | null;
  /** Read again after the charge claim, so a webhook that landed during the claim is visible. */
  rereadFailure?: () => Promise<string | null>;
  decline: (intentId: string) => Promise<{ status: number; body: Record<string, unknown>; attempted: boolean } | null>;
  claimPayment: () => Promise<{ ok: true; paymentId: string; token: string | null } | AuthenticationRetryResult>;
  recordStripe5xx: (message: string) => Promise<void>;
  logStripe: (message: string) => void;
}): Promise<AuthenticationRetryResult> {
  let reason = input.lastFailureReason;
  const live = input.live;
  if (live && isLaundryAuthenticationFailure({ status: live.status, errorCode: live.errorCode })) {
    const stopped = await input.decline(live.id);
    if (stopped) return { ...stopped, intentId: live.id, paymentId: null, token: null };
    reason = LAUNDRY_AUTHENTICATION_FAILURE;
  }
  if (confirmModeAfterAuthenticationFailure({
    failedAuthentication: reason === LAUNDRY_AUTHENTICATION_FAILURE,
    ownerRetry: input.ownerRetry,
  }) === "decline_only") {
    return {
      status: 402,
      body: {
        ok: false,
        code: "payment_needed",
        message: "The bank did not verify this card. You can try another card.",
      },
      attempted: true,
      intentId: null,
      paymentId: null,
      token: null,
    };
  }
  const claimed = await input.claimPayment();
  if (!("ok" in claimed)) return claimed;
  const freshReason = input.rereadFailure ? await input.rereadFailure() : null;
  if (freshReason === LAUNDRY_AUTHENTICATION_FAILURE) reason = freshReason;
  const mode = confirmModeAfterAuthenticationFailure({
    failedAuthentication: reason === LAUNDRY_AUTHENTICATION_FAILURE,
    ownerRetry: input.ownerRetry,
  });
  if (mode !== "on_session") {
    return {
      status: 402,
      body: {
        ok: false,
        code: "payment_needed",
        message: "The bank did not verify this card. You can try another card.",
      },
      attempted: true,
      intentId: null,
      paymentId: claimed.paymentId,
      token: claimed.token,
    };
  }
  const created = await createIntentForClaim({
    claim: { action: "claimed", paymentId: claimed.paymentId },
    orderId: input.orderId,
    create: async (idempotencyKey) => {
      const params = {
        amount: input.amountCents,
        currency: "usd",
        customer: input.customerId,
        payment_method: input.paymentMethodId,
        payment_method_types: ["card"],
        metadata: {
          kind: "bags",
          order_id: input.orderId,
          user_id: input.userId,
          payment_id: claimed.paymentId,
          bags: String(input.bagCount),
          amount_cents: String(input.amountCents),
        },
        description: `Rapidual laundry · ${input.bagCount} bag(s)`,
      };
      try {
        return await input.stripe.paymentIntents.create(params, { idempotencyKey });
      } catch (error) {
        if (!stripeUnavailable(error)) throw error;
        return await input.stripe.paymentIntents.create(params, { idempotencyKey });
      }
    },
  });
  if (!created.id) {
    return {
      status: 503,
      body: laundryClientHold("payment_provider_unavailable"),
      attempted: false,
      intentId: null,
      paymentId: claimed.paymentId,
      token: claimed.token,
    };
  }
  try {
    const confirmed = await input.stripe.paymentIntents.confirm(created.id, {
      payment_method: input.paymentMethodId,
      off_session: false,
      use_stripe_sdk: true,
    }, {
      idempotencyKey: laundryConfirmIdempotencyKey({ orderId: input.orderId, paymentId: claimed.paymentId }),
    });
    const body = laundryRetryAuthenticationBody({
      ownsOrder: true,
      paymentIntentId: created.id,
      clientSecret: confirmed.client_secret ?? null,
    });
    if (!body) {
      return {
        status: 503,
        body: laundryClientHold("payment_provider_unavailable"),
        attempted: true,
        intentId: created.id,
        paymentId: claimed.paymentId,
        token: claimed.token,
      };
    }
    return { status: 200, body, attempted: true, intentId: created.id, paymentId: claimed.paymentId, token: claimed.token };
  } catch (error) {
    const failure = confirmFailureResult(error);
    if (failure.kind === "unavailable") {
      await input.recordStripe5xx(failure.stripeText);
      return {
        status: 503,
        body: laundryClientHold("payment_provider_unavailable"),
        attempted: true,
        intentId: created.id,
        paymentId: claimed.paymentId,
        token: claimed.token,
      };
    }
    input.logStripe(failure.stripeText);
    return {
      status: 402,
      body: { ok: false, code: "payment_needed", message: failure.message },
      attempted: true,
      intentId: created.id,
      paymentId: claimed.paymentId,
      token: claimed.token,
    };
  }
}

/** Cancel lost the race to a success. Finish that PaymentIntent once. */
export async function payOrderIfCancelSucceeded(input: {
  cancelResult: "canceled" | "succeeded" | "processing" | "open" | "failed";
  finish: () => Promise<string | null>;
}): Promise<"paid" | "pending" | "not_succeeded" | "finish_failed"> {
  if (input.cancelResult === "processing") return "pending";
  if (input.cancelResult !== "succeeded") return "not_succeeded";
  const problem = await input.finish();
  return problem ? "finish_failed" : "paid";
}

export function parseLaundryRetryBody(value: unknown): {
  orderId?: string;
  cardUpdated?: boolean;
  runDue?: boolean;
  sweepStuck?: boolean;
} {
  if (!value || typeof value !== "object") return {};
  const row = value as Record<string, unknown>;
  return {
    orderId: typeof row.orderId === "string" ? row.orderId : undefined,
    cardUpdated: row.cardUpdated === true,
    runDue: row.runDue === true,
    sweepStuck: row.sweepStuck === true,
  };
}

/**
 * A same-card retry confirms the open PaymentIntent.
 * A replacement card cancels that intent before a new one is created.
 * Bank verification stays in the app instead of another off-session confirm.
 */
export function planLaundryRetry(input: {
  orderId: string;
  bagCount: number;
  amountCents: number;
  promoCode: string | null;
  paymentMethodId: string;
  rush: boolean;
  storedBagCount: number | null;
  paid: boolean;
  existing: BagIntentView | null;
  cardUpdated: boolean;
  holdsEnabled?: boolean;
  holdExpired?: boolean;
}): LaundryRetryPlan {
  const existing = input.existing;
  if (existing && openLaundryAuthentication({
    holdsEnabled: input.holdsEnabled === true,
    status: existing.status,
    errorCode: intentErrorCode(existing),
    holdExpired: input.holdExpired,
  })) {
    return { action: "needs_authentication", paymentIntentId: existing.id };
  }
  if (input.cardUpdated && existing && RETRY_OPEN.has(existing.status)) {
    // Same PaymentIntent. Confirm passes the new card. A new key would be a second charge.
    return { action: "confirm_existing", paymentIntentId: existing.id };
  }
  return planBagCharge(input);
}

export function paymentNeededNotice(input: {
  orderId: string;
  amountCents: number;
  brand: string;
  last4: string;
}): { title: string; body: string; url: string } | null {
  const notice = paymentNeededPush({
    brand: input.brand,
    last4: input.last4,
    amount: formatUsdFromCents(input.amountCents),
  });
  if (!notice) return null;
  return { ...notice, url: `/orders/${input.orderId}` };
}

export interface LaundryChargeGate {
  allowed: boolean;
  reason: string;
  token: string | null;
  cancelIntentId: string | null;
  paymentIntentId: string | null;
}

/** Reads prepare_laundry_charge / commit_laundry_charge_intent. A paid row never proceeds. */
export function readLaundryChargeGate(data: unknown): LaundryChargeGate | null {
  if (!data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  if (typeof row.allowed !== "boolean" || typeof row.reason !== "string") return null;
  return {
    allowed: row.allowed,
    reason: row.reason,
    token: typeof row.token === "string" ? row.token : null,
    cancelIntentId: typeof row.cancel_intent_id === "string" ? row.cancel_intent_id : null,
    paymentIntentId: typeof row.payment_intent_id === "string" ? row.payment_intent_id : null,
  };
}

export async function postCustomerPush(
  fetchImpl: typeof fetch,
  env: { supabaseUrl: string; pushSecret: string | undefined },
  payload: { userId: string; title: string; body: string; url?: string },
): Promise<{ ok: boolean }> {
  if (!env.supabaseUrl || !env.pushSecret) return { ok: false };
  try {
    const res = await fetchImpl(`${env.supabaseUrl.replace(/\/$/, "")}/functions/v1/send-push`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-push-secret": env.pushSecret,
      },
      body: JSON.stringify(payload),
    });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}
