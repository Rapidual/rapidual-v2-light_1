/**
 * Server-side money rules shared by Supabase Edge Functions and unit tests.
 *
 * This file must stay free of Deno, Node, and `@rapidual/shared` imports so the
 * edge bundle can load it directly and Vitest can load it without a runtime.
 * Dollar amounts in `@rapidual/utils` `pickupQuote` are the same ladder; charges
 * are computed here in integer cents so a client cannot move the price.
 */

import { MIN_CHARGE_CENTS, bagTierCents } from "./ladder.ts";

export { BAG_BASE_CENTS, BAG_FLOOR_CENTS, BAG_STEP_CENTS, MIN_CHARGE_CENTS, bagTierCents } from "./ladder.ts";
export { laundryChargeIdempotencyKey } from "./idempotency.ts";

/** Server only. The apps must not import this file, so a code never ships in a build. */
export const LAUNDRY_PROMOS: Record<
  string,
  { kind: "percent"; percent: number } | { kind: "credit"; cents: number }
> = {
  WELCOME15: { kind: "percent", percent: 15 },
  RAPID15: { kind: "percent", percent: 15 },
  FREEDEL: { kind: "credit", cents: 500 },
};

/**
 * Credit from bringing a friend. The amount is in the code, so everything that prices an
 * order by its code already gets it right: the charge, the receipt, and each refund. The
 * database is what makes it safe. It refuses one of these on an order unless it gave that
 * exact code to that customer (0087).
 */
const CREDIT = /^CR(\d{3,4})-[A-Z0-9]{6}$/;
export function creditCents(code: string): number | null {
  const cents = Number(CREDIT.exec(code)?.[1] ?? 0);
  return cents >= 100 && cents <= 2500 ? cents : null;
}

/**
 * A partner's code as the order keeps it, with its terms in it: P15-COAST is 15% off, D1000-DESK is $10. The customer
 * types only the word. The database writes the rest, and refuses one it didn't write (0131, private.partner_code_check).
 */
export function partnerTerms(code: string): { percent: number } | { cents: number } | null {
  const [, kind, n] = /^(?:(P)(?=\d{2}-)|(D)(?=\d{4}-))(\d+)-[A-Z0-9]{3,16}$/.exec(code)?.filter((x) => x !== undefined) ?? [], amount = Number(n);
  if (kind === "P") return amount >= 5 && amount <= 50 ? { percent: amount } : null;
  return kind === "D" && amount >= 100 && amount <= 2500 ? { cents: amount } : null;
}

export interface LaundryQuote {
  bags: number;
  tierCents: number;
  /** bags × tier, before promo. */
  subtotalCents: number;
  discountCents: number;
  /** Amount a PaymentIntent must use. */
  amountCents: number;
  /** Normalized allow-listed code, or null when missing or unknown. */
  promoCode: string | null;
}

/**
 * Charge for a counted laundry order.
 * Promo applies to the bag subtotal only.
 * Unknown codes are ignored rather than trusted as a client-supplied discount.
 */
export function quoteLaundryCharge(bags: number, promoCode?: string | null): LaundryQuote {
  const n = Math.max(0, Math.floor(Number.isFinite(bags) ? bags : 0));
  const tierCents = n > 0 ? bagTierCents(n) : 0;
  const subtotalCents = n * tierCents;
  const code = (promoCode ?? "").trim().toUpperCase();
  const terms = partnerTerms(code);
  const promo = terms && "percent" in terms ? { kind: "percent" as const, percent: terms.percent } : code ? LAUNDRY_PROMOS[code] : undefined;
  const credit = terms && "cents" in terms ? terms.cents : creditCents(code);
  if (credit !== null) {
    // Never under the smallest charge a card can take. Fewer bags than booked must not leave an order nobody can pay for.
    const off = Math.min(credit, Math.max(0, subtotalCents - MIN_CHARGE_CENTS));
    return { bags: n, tierCents, subtotalCents, discountCents: off, amountCents: subtotalCents - off, promoCode: code };
  }
  const discountCents = !promo
    ? 0
    : promo.kind === "percent"
      ? Math.round((subtotalCents * promo.percent) / 100)
      : Math.min(subtotalCents, promo.cents);
  return {
    bags: n,
    tierCents,
    subtotalCents,
    discountCents,
    amountCents: subtotalCents - discountCents,
    promoCode: promo ? code : null,
  };
}

export interface CatalogProduct {
  id: string;
  retailerId: string;
  name: string;
  unitPriceCents: number;
  active: boolean;
}

export interface CartRequestLine {
  productId?: string;
  retailerId?: string;
  name?: string;
  qty?: number;
  /** Ignored. Kept so a tampered client payload cannot set the charge. */
  unitPriceCents?: number;
}

export interface PricedCartLine {
  productId: string;
  retailerId: string;
  name: string;
  qty: number;
  unitPriceCents: number;
}

export type PricedCart =
  | { ok: true; subtotalCents: number; items: PricedCartLine[] }
  | { ok: false; message: string };

const MAX_LINES = 40;
const MAX_QTY = 99;

/**
 * Recompute a marketplace cart from the server catalog.
 * Client unit prices and display names are never used.
 */
export function priceCartLines(lines: CartRequestLine[] | null | undefined, catalog: CatalogProduct[]): PricedCart {
  if (!Array.isArray(lines) || lines.length === 0) return { ok: false, message: "Empty cart" };
  if (lines.length > MAX_LINES) return { ok: false, message: "Too many items" };
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const items: PricedCartLine[] = [];
  for (const line of lines) {
    const productId = line?.productId;
    const qty = line?.qty;
    if (typeof productId !== "string" || productId.length === 0) return { ok: false, message: "Invalid line item" };
    if (!Number.isInteger(qty) || qty == null || qty < 1 || qty > MAX_QTY) return { ok: false, message: "Invalid line item" };
    const product = byId.get(productId);
    if (!product || !product.active) return { ok: false, message: `Unknown product ${productId}` };
    if (!Number.isInteger(product.unitPriceCents) || product.unitPriceCents < 0) {
      return { ok: false, message: `Unknown product ${productId}` };
    }
    if (line.retailerId && line.retailerId !== product.retailerId) {
      return { ok: false, message: `Product ${productId} is not sold by that retailer` };
    }
    items.push({
      productId: product.id,
      retailerId: product.retailerId,
      name: product.name,
      qty,
      unitPriceCents: product.unitPriceCents,
    });
  }
  const subtotalCents = items.reduce((sum, line) => sum + line.unitPriceCents * line.qty, 0);
  if (subtotalCents < MIN_CHARGE_CENTS) return { ok: false, message: "Order minimum is $0.50" };
  return { ok: true, subtotalCents, items };
}

export interface StripeChargeView {
  id: string;
  amount: number;
  /** Null when the event payload omitted it. A succeeded charge must still match. */
  amountReceived: number | null;
  currency: string;
  customerId: string | null;
  metadata: Record<string, string | undefined>;
}

export interface ExpectedOrderPayment {
  orderId: string;
  userId: string;
  /** Server-computed cents stored before the customer paid. Null means "do not settle". */
  expectedAmountCents: number | null;
  /** PaymentIntent id written by our edge function, not by the client. */
  paymentIntentId: string | null;
  stripeCustomerId: string | null;
  alreadySettled: boolean;
}

export type ChargeDecision =
  | { action: "settle" }
  | { action: "already_settled" }
  | { action: "reject"; reason: string };

/**
 * Decide whether a signature-verified `payment_intent.succeeded` may settle an order.
 * Metadata is only a hint: the stored PaymentIntent id, amount, currency, and
 * Stripe customer all have to match the order row.
 */
export function decideSucceededCharge(pi: StripeChargeView, order: ExpectedOrderPayment | null): ChargeDecision {
  if (!order) return { action: "reject", reason: "Order not found" };

  const metaOrder = (pi.metadata.order_id || pi.metadata.retail_order_id || "").trim();
  if (metaOrder && metaOrder !== order.orderId) {
    return { action: "reject", reason: "Metadata order does not match this order" };
  }
  const metaUser = (pi.metadata.user_id || "").trim();
  if (metaUser && metaUser !== order.userId) {
    return { action: "reject", reason: "Metadata customer does not match this order" };
  }
  if (!order.paymentIntentId || order.paymentIntentId !== pi.id) {
    return { action: "reject", reason: "PaymentIntent does not match the one stored for this order" };
  }
  if (!order.stripeCustomerId || order.stripeCustomerId !== pi.customerId) {
    return { action: "reject", reason: "Charge customer does not match the order's Stripe customer" };
  }
  if (pi.currency.toLowerCase() !== "usd") {
    return { action: "reject", reason: "Unexpected currency" };
  }
  if (
    order.expectedAmountCents == null ||
    !Number.isInteger(order.expectedAmountCents) ||
    order.expectedAmountCents < MIN_CHARGE_CENTS
  ) {
    return { action: "reject", reason: "Order has no server-computed amount" };
  }
  if (pi.amount !== order.expectedAmountCents) {
    return { action: "reject", reason: "Charge amount does not match the order" };
  }
  if (pi.amountReceived == null || pi.amountReceived !== order.expectedAmountCents) {
    return { action: "reject", reason: "Amount received does not match the order" };
  }
  if (order.alreadySettled) return { action: "already_settled" };
  return { action: "settle" };
}

export interface SetupIntentView {
  id: string;
  status: string;
  customerId: string | null;
  paymentMethodId: string | null;
  metadata: Record<string, string | undefined>;
}

export interface ExpectedSetup {
  orderId: string;
  userId: string;
  stripeCustomerId: string | null;
  alreadyCharged: boolean;
}

export type SetupDecision =
  | { action: "save"; paymentMethodId: string }
  | { action: "reject"; reason: string };

/** A succeeded SetupIntent may be saved only onto the order it was created for. */
export function decideSetupIntent(si: SetupIntentView, order: ExpectedSetup | null): SetupDecision {
  if (!order) return { action: "reject", reason: "Order not found" };
  if (order.alreadyCharged) return { action: "reject", reason: "Order already charged" };
  if (si.status !== "succeeded") return { action: "reject", reason: "SetupIntent has not succeeded" };
  if ((si.metadata.kind || "") !== "laundry_setup") return { action: "reject", reason: "Unexpected setup kind" };
  if ((si.metadata.order_id || "") !== order.orderId) {
    return { action: "reject", reason: "SetupIntent is for a different order" };
  }
  if ((si.metadata.user_id || "") !== order.userId) {
    return { action: "reject", reason: "SetupIntent customer does not match this order" };
  }
  if (!order.stripeCustomerId || si.customerId !== order.stripeCustomerId) {
    return { action: "reject", reason: "SetupIntent customer does not match the profile" };
  }
  if (!si.paymentMethodId) return { action: "reject", reason: "No payment method on SetupIntent" };
  return { action: "save", paymentMethodId: si.paymentMethodId };
}

/** Constant-time string compare. Empty values never match, including empty-to-empty. */

/** A declined or unconfirmed bag PaymentIntent is payment_needed. The bags still go back. */
export function applyChargeFailure(paymentIntentStatus: string): { paymentStatus: "payment_needed" | "charging" } {
  if (paymentIntentStatus === "succeeded" || paymentIntentStatus === "processing") {
    return { paymentStatus: "charging" };
  }
  return { paymentStatus: "payment_needed" };
}

/** Next automatic retry. Delays come from config; they are not an attempt counter in the Stripe key. */
export function nextRetryAt(input: { attempt: number; delaysMinutes: number[]; now: Date }): Date {
  const delay = input.delaysMinutes[input.attempt] ?? 0;
  return new Date(input.now.getTime() + delay * 60 * 1000);
}

/**
 * A retry reuses the order key. A key that already succeeded does not create another PaymentIntent.
 * payment_needed is cleared only after that one charge succeeds.
 */
export function settleLaundryRetry(input: {
  idempotencyKey: string;
  succeededKeys: readonly string[];
}): {
  paymentIntentsCreated: number;
  paymentStatus: "charged";
  idempotencyKey: string;
  createdNew: boolean;
} {
  if (input.succeededKeys.includes(input.idempotencyKey)) {
    return {
      paymentIntentsCreated: input.succeededKeys.length,
      paymentStatus: "charged",
      idempotencyKey: input.idempotencyKey,
      createdNew: false,
    };
  }
  return {
    paymentIntentsCreated: input.succeededKeys.length + 1,
    paymentStatus: "charged",
    idempotencyKey: input.idempotencyKey,
    createdNew: true,
  };
}

export function secretsEqual(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  if (provided.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < provided.length; i++) mismatch |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}
