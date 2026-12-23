import {
  applyChargeFailure,
  decideSetupIntent,
  decideSucceededCharge,
  laundryChargeIdempotencyKey,
  MIN_CHARGE_CENTS,
  quoteLaundryCharge,
  type ExpectedOrderPayment,
  type ExpectedSetup,
} from "../billing.ts";
import {
  ACTIVE_ORDER_MESSAGE,
  isStripeCustomerAlreadyGone,
  orderIsActive,
  runAccountDeletion,
  type MarkDeletionPendingResult,
  type StripeCustomerDeleteError,
} from "../accountDeletion.ts";

/** JSON result from an edge handler. `text` is a non-JSON body (webhook signature errors). */
export interface HandlerResult {
  status: number;
  body?: Record<string, unknown>;
  text?: string;
}

export interface LaundryOrderRow {
  id: string;
  user_id: string;
  rush: boolean;
  promo_code: string | null;
  payment_status: string;
  stripe_payment_method_id: string | null;
  paid: boolean;
  amount_cents: number | null;
  stripe_payment_intent_id: string | null;
  bag_count: number;
}

export interface PaymentIntentSnapshot {
  id: string;
  status: string;
  amount: number;
}

export interface BagCountDeps {
  authorized: boolean;
  stripeConfigured: boolean;
  getOrder: (orderId: string) => Promise<LaundryOrderRow | null>;
  getStripeCustomerId: (userId: string) => Promise<string | null>;
  retrievePaymentMethodCustomer: (paymentMethodId: string) => Promise<string | null>;
  retrievePaymentIntent: (id: string) => Promise<PaymentIntentSnapshot>;
  createPaymentIntent: (input: {
    amount: number;
    customer: string;
    paymentMethod: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
  }) => Promise<{ id: string }>;
  confirmPaymentIntent: (id: string, paymentMethod: string) => Promise<PaymentIntentSnapshot>;
  /** Returns an error message, or null. `matchIntentId` is the extra equality filter on failure updates. */
  updateOrder: (id: string, patch: Record<string, unknown>, matchIntentId?: string) => Promise<string | null>;
}

const MAX_BAGS = 40;

/** WashHQ bag count. Mirrors supabase/functions/stripe-record-bag-count. */
export async function handleRecordBagCount(
  input: { orderId?: unknown; bagCount?: unknown },
  deps: BagCountDeps,
): Promise<HandlerResult> {
  if (!deps.authorized) return { status: 403, body: { ok: false, message: "Forbidden" } };
  if (!deps.stripeConfigured) {
    return { status: 503, body: { ok: false, code: "not_configured", message: "Stripe is not configured" } };
  }

  const orderId = input.orderId;
  const count = Number(input.bagCount);
  if (!orderId || typeof orderId !== "string" || !Number.isInteger(count) || count < 1 || count > MAX_BAGS) {
    return { status: 400, body: { ok: false, message: "orderId and a bag count from 1 to 40 are required" } };
  }

  const order = await deps.getOrder(orderId);
  if (!order) return { status: 404, body: { ok: false, message: "Order not found" } };
  if (order.paid === true || order.payment_status === "charged" || order.payment_status === "paid") {
    return {
      status: 200,
      body: {
        ok: true,
        alreadyCharged: true,
        amountCents: order.amount_cents,
        bagCount: order.bag_count,
        message: "Order is already charged.",
      },
    };
  }
  if (order.payment_status !== "method_saved" || !order.stripe_payment_method_id) {
    return { status: 409, body: { ok: false, message: "This order has no saved payment method yet" } };
  }

  const quote = quoteLaundryCharge(count, order.promo_code);
  if (quote.amountCents < MIN_CHARGE_CENTS) {
    return { status: 400, body: { ok: false, message: "Computed charge is below the minimum" } };
  }

  const customerId = await deps.getStripeCustomerId(order.user_id);
  if (!customerId) return { status: 409, body: { ok: false, message: "Customer has no Stripe profile" } };

  const pmCustomer = await deps.retrievePaymentMethodCustomer(order.stripe_payment_method_id);
  if (pmCustomer !== customerId) {
    return { status: 409, body: { ok: false, message: "Saved card does not belong to this customer" } };
  }

  if (order.stripe_payment_intent_id) {
    const existing = await deps.retrievePaymentIntent(order.stripe_payment_intent_id);
    if (existing.status === "succeeded") {
      if (order.bag_count !== count) {
        return {
          status: 409,
          body: {
            ok: false,
            message: `Already charged for ${order.bag_count} bags. Refund that payment in Stripe before recounting.`,
          },
        };
      }
      return { status: 200, body: { ok: true, alreadyCharged: true, amountCents: existing.amount, paymentIntentId: existing.id } };
    }
    if (existing.status === "processing") {
      return { status: 200, body: { ok: true, pending: true, amountCents: existing.amount, paymentIntentId: existing.id } };
    }
  }

  const intent = await deps.createPaymentIntent({
    amount: quote.amountCents,
    customer: customerId,
    paymentMethod: order.stripe_payment_method_id,
    metadata: {
      kind: "bags",
      order_id: order.id,
      user_id: order.user_id,
      bags: String(count),
      rush: String(order.rush === true),
      amount_cents: String(quote.amountCents),
    },
    idempotencyKey: laundryChargeIdempotencyKey({
      orderId: order.id,
      bagCount: count,
      rush: order.rush === true,
      promoCode: quote.promoCode,
      paymentMethodId: order.stripe_payment_method_id,
    }),
  });

  const saveError = await deps.updateOrder(order.id, {
    bag_count: count,
    per_bag_price: quote.tierCents / 100,
    amount_cents: quote.amountCents,
    counted_at: new Date().toISOString(),
    stripe_payment_intent_id: intent.id,
    payment_status: "charging",
    paid: false,
  });
  if (saveError) return { status: 500, body: { ok: false, message: saveError } };

  let confirmed: PaymentIntentSnapshot;
  try {
    confirmed = await deps.confirmPaymentIntent(intent.id, order.stripe_payment_method_id);
  } catch (e) {
    const current = await deps.retrievePaymentIntent(intent.id);
    if (current.status === "succeeded" || current.status === "processing") {
      confirmed = current;
    } else {
      await deps.updateOrder(order.id, { payment_status: applyChargeFailure(current.status).paymentStatus }, intent.id);
      return {
        status: 402,
        body: {
          ok: false,
          message: e instanceof Error ? e.message : "Card was declined",
          paymentIntentId: intent.id,
        },
      };
    }
  }

  if (confirmed.status !== "succeeded" && confirmed.status !== "processing") {
    await deps.updateOrder(order.id, { payment_status: applyChargeFailure(confirmed.status).paymentStatus }, intent.id);
    return {
      status: 402,
      body: {
        ok: false,
        message: "The card needs to be updated before this pickup can be charged.",
        status: confirmed.status,
        paymentIntentId: intent.id,
      },
    };
  }

  return {
    status: 200,
    body: {
      ok: true,
      status: confirmed.status,
      amountCents: quote.amountCents,
      bagCount: count,
      paymentIntentId: intent.id,
      message: "Charge submitted. The order is marked paid when the webhook verifies the amount and customer.",
    },
  };
}

export interface TipOrderRow {
  id: string;
  stage?: string;
  tip_cents?: number;
  stripe_tip_payment_intent_id?: string | null;
}

export interface TipDeps {
  stripeConfigured: boolean;
  getOrder: (orderId: string, userId: string) => Promise<TipOrderRow | null>;
  ensureCustomer: (userId: string, email?: string) => Promise<string>;
  createPaymentIntent: (input: {
    amount: number;
    customer: string;
    metadata: Record<string, string>;
  }) => Promise<{ id: string; client_secret: string | null; status?: string }>;
  cancelPaymentIntent: (id: string) => Promise<void>;
  saveTip: (orderId: string, userId: string, paymentIntentId: string, cents: number) => Promise<string | null>;
}

/** Tip PaymentIntent. Mirrors supabase/functions/stripe-charge-tip. */
export async function handleChargeTip(
  input: { orderId?: unknown; tipCents?: unknown },
  user: { id: string; email?: string } | null,
  deps: TipDeps,
): Promise<HandlerResult> {
  if (!deps.stripeConfigured) {
    return { status: 200, body: { ok: false, code: "not_configured", message: "Stripe is not configured" } };
  }

  const cents = Number(input.tipCents);
  if (!input.orderId || !Number.isInteger(cents) || cents < 50 || cents > 20000) {
    return { status: 400, body: { ok: false, message: "Invalid tip" } };
  }
  const orderId = input.orderId as string;

  if (!user) return { status: 401, body: { ok: false, message: "Not authenticated" } };

  const order = await deps.getOrder(orderId, user.id);
  if (!order) return { status: 404, body: { ok: false, message: "Order not found" } };

  const customer = await deps.ensureCustomer(user.id, user.email);
  const intent = await deps.createPaymentIntent({
    amount: cents,
    customer,
    metadata: { kind: "tip", user_id: user.id, order_id: orderId, tip_cents: String(cents) },
  });
  if (!intent.client_secret) return { status: 500, body: { ok: false, message: "Could not start tip" } };

  const error = await deps.saveTip(orderId, user.id, intent.id, cents);
  if (error) {
    await deps.cancelPaymentIntent(intent.id);
    return { status: 500, body: { ok: false, message: error } };
  }

  return { status: 200, body: { ok: true, clientSecret: intent.client_secret, amountCents: cents } };
}

export interface StripeEvent {
  id: string;
  type: string;
  created: number;
  data: { object: Record<string, unknown> };
}

export interface RetailExpected extends ExpectedOrderPayment {
  status: string;
  blocked: boolean;
}

export interface WebhookDeps {
  webhookSecret: string | null;
  constructEvent: (rawBody: string, signature: string, secret: string) => Promise<StripeEvent>;
  loadSetup: (orderId: string) => Promise<ExpectedSetup | null>;
  saveSetup: (orderId: string, userId: string, paymentMethodId: string) => Promise<string | null>;
  loadLaundry: (orderId: string, kind: "bags" | "tip") => Promise<ExpectedOrderPayment | null>;
  markBagsPaid: (orderId: string, paymentIntentId: string) => Promise<string | null>;
  markTipPaid: (orderId: string, paymentIntentId: string, tipCents: number) => Promise<string | null>;
  loadRetail: (orderId: string) => Promise<RetailExpected | null>;
  markRetailPaid: (orderId: string, paymentIntentId: string) => Promise<string | null>;
}

/** Stripe webhook. Mirrors supabase/functions/stripe-webhook. */
export async function handleStripeWebhook(
  rawBody: string,
  signature: string | null,
  deps: WebhookDeps,
): Promise<HandlerResult> {
  if (!signature || !deps.webhookSecret) {
    return { status: 400, text: "Missing signature" };
  }

  let event: StripeEvent;
  try {
    event = await deps.constructEvent(rawBody, signature, deps.webhookSecret);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { status: 400, text: `Signature verification failed: ${message}` };
  }

  if (event.type === "setup_intent.succeeded") {
    const si = event.data.object as {
      id: string;
      status: string;
      customer: unknown;
      payment_method: unknown;
      metadata?: Record<string, string> | null;
    };
    const view = setupViewOf(si);
    if (view.metadata.kind !== "laundry_setup" || !view.metadata.order_id) {
      return { status: 200, body: { received: true, applied: false } };
    }
    const expected = await deps.loadSetup(view.metadata.order_id);
    const decision = decideSetupIntent(view, expected);
    if (decision.action === "save" && expected) {
      const error = await deps.saveSetup(expected.orderId, expected.userId, decision.paymentMethodId);
      if (error) return { status: 500, body: { received: true, applied: false } };
      return { status: 200, body: { received: true, applied: true } };
    }
    return { status: 200, body: { received: true, applied: false } };
  }

  if (event.type === "payment_intent.succeeded") {
    const applied = await settleSucceeded(event, deps);
    if (!applied.ok && applied.retry) return { status: 500, body: { received: true, applied: false } };
    if (!applied.ok) return { status: 200, body: { received: true, applied: false, reason: applied.reason } };
    return { status: 200, body: { received: true, applied: applied.ok } };
  }

  return { status: 200, body: { received: true, applied: false } };
}

async function settleSucceeded(
  event: StripeEvent,
  deps: WebhookDeps,
): Promise<{ ok: true } | { ok: false; reason: string; retry?: boolean }> {
  const pi = event.data.object as {
    id: string;
    amount: number;
    amount_received?: number | null;
    currency: string;
    customer: unknown;
    metadata?: Record<string, string> | null;
  };
  const view = {
    id: pi.id,
    amount: pi.amount,
    amountReceived: typeof pi.amount_received === "number" ? pi.amount_received : null,
    currency: pi.currency,
    customerId: idOf(pi.customer),
    metadata: pi.metadata ?? {},
  };
  const kind = (view.metadata.kind || "").trim();

  if (kind === "cart") {
    const retailId = (view.metadata.retail_order_id || "").trim();
    if (!retailId) return { ok: false, reason: "Missing retail order id" };
    const expected = await deps.loadRetail(retailId);
    if (expected?.blocked) return { ok: false, reason: "Retail order is canceled" };
    const decision = decideSucceededCharge(view, expected);
    if (decision.action === "reject") return { ok: false, reason: decision.reason };
    if (expected && expected.status === "pending_payment") {
      const error = await deps.markRetailPaid(expected.orderId, view.id);
      if (error) return { ok: false, reason: error, retry: true };
    }
    return { ok: true };
  }

  if (kind !== "bags" && kind !== "tip") return { ok: false, reason: "Unknown payment kind" };
  const orderId = (view.metadata.order_id || "").trim();
  if (!orderId) return { ok: false, reason: "Missing order id" };
  const expected = await deps.loadLaundry(orderId, kind);
  const decision = decideSucceededCharge(view, expected);
  if (decision.action === "reject") return { ok: false, reason: decision.reason };
  if (!expected) return { ok: false, reason: "Order not found" };

  if (kind === "bags") {
    const error = await deps.markBagsPaid(expected.orderId, view.id);
    if (error) return { ok: false, reason: error, retry: true };
  } else {
    const error = await deps.markTipPaid(expected.orderId, view.id, expected.expectedAmountCents ?? 0);
    if (error) return { ok: false, reason: error, retry: true };
  }
  return { ok: true };
}

function idOf(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value && typeof (value as { id: unknown }).id === "string") {
    return (value as { id: string }).id;
  }
  return null;
}

function setupViewOf(si: {
  id: string;
  status: string;
  customer: unknown;
  payment_method: unknown;
  metadata?: Record<string, string> | null;
}) {
  return {
    id: si.id,
    status: si.status,
    customerId: idOf(si.customer),
    paymentMethodId: idOf(si.payment_method),
    metadata: si.metadata ?? {},
  };
}

/** Unsettled laundry money. A delivered order in one of these states still blocks deletion. */
const UNSETTLED_PAYMENT = new Set(["unpaid", "method_saved", "charging", "failed", "payment_needed", "authentication_required"]);

export interface DeleteAccountOrder {
  stage: string;
  paymentStatus?: string | null;
  paid?: boolean | null;
}

export interface StoredPhoto {
  bucket: string;
  path: string;
}

export interface DeleteAccountDeps {
  deleteUser: (id: string) => Promise<string | null>;
  orders?: DeleteAccountOrder[];
  retail?: { status: string }[];
  stripeCustomerId?: string | null;
  markDeletionPending?: (userId: string) => Promise<MarkDeletionPendingResult>;
  listPaymentIntentStatuses?: (customerId: string) => Promise<string[]>;
  deleteStripeCustomer?: (customerId: string) => Promise<void | "already_gone" | "error">;
  photos?: StoredPhoto[];
  removePhotos?: (files: StoredPhoto[]) => Promise<void>;
  anonymize?: (userId: string) => Promise<string | null>;
  purgeNames?: (userId: string) => Promise<void>;
}

export function deletionBlocked(orders: DeleteAccountOrder[] | undefined, retail: { status: string }[] | undefined): boolean {
  if (orders?.some((order) => {
    if (orderIsActive(order.stage)) return true;
    if (order.stage !== "delivered" || order.paid === true) return false;
    const status = order.paymentStatus ?? "";
    return UNSETTLED_PAYMENT.has(status);
  })) return true;
  return retail?.some((row) => orderIsActive(row.status)) ?? false;
}

/** Account deletion. This is the function the edge handler calls. */
export async function handleDeleteAccount(
  input: { confirm?: unknown },
  user: { id: string } | null,
  deps: DeleteAccountDeps,
): Promise<HandlerResult> {
  const blocked = deletionBlocked(deps.orders, deps.retail);
  const result = await runAccountDeletion(input.confirm, {
    getUser: async () => user,
    blockReason: async () => (blocked ? ACTIVE_ORDER_MESSAGE : null),
    markDeletionPending: async (id) => {
      if (!deps.markDeletionPending) return "marked";
      return deps.markDeletionPending(id);
    },
    stripeCustomerId: async () => deps.stripeCustomerId ?? null,
    stripeConfigured: () => Boolean(deps.stripeCustomerId),
    removeStoredFiles: async () => {
      if (deps.photos && deps.photos.length > 0 && deps.removePhotos) {
        await deps.removePhotos(deps.photos);
      }
    },
    listPaymentIntentStatuses: async (customerId) => {
      if (!deps.listPaymentIntentStatuses) return [];
      return deps.listPaymentIntentStatuses(customerId);
    },
    deleteStripeCustomer: async (customerId) => {
      if (!deps.deleteStripeCustomer) return "deleted";
      try {
        await deps.deleteStripeCustomer(customerId);
        return "deleted";
      } catch (error) {
        const shape = stripeShape(error);
        if (isStripeCustomerAlreadyGone(shape)) return "already_gone";
        return "error";
      }
    },
    applePlan: async () => ({ action: "skip", reason: "not_apple" }),
    revokeApple: async () => "revoked",
    recordAppleSkip: () => undefined,
    anonymize: async (id) => {
      if (deps.purgeNames) await deps.purgeNames(id);
      if (!deps.anonymize) return { ok: true };
      const error = await deps.anonymize(id);
      if (!error) return { ok: true };
      if (error.includes(ACTIVE_ORDER_MESSAGE)) {
        return { ok: false, blocked: true, message: ACTIVE_ORDER_MESSAGE };
      }
      throw new Error(error);
    },
    deleteAuthUser: async (id) => {
      const error = await deps.deleteUser(id);
      if (!error) return "deleted";
      if (/not found/i.test(error)) return "already_gone";
      return "error";
    },
  });
  return {
    status: result.status,
    body: {
      ok: result.ok,
      ...(result.message ? { message: result.message } : {}),
      ...(result.code ? { code: result.code } : {}),
      ...(result.nothingDeleted ? { nothingDeleted: true } : {}),
    },
  };
}

function stripeShape(error: unknown): StripeCustomerDeleteError {
  if (typeof error !== "object" || error === null) return {};
  const candidate = error as { statusCode?: unknown; code?: unknown };
  return {
    statusCode: typeof candidate.statusCode === "number" ? candidate.statusCode : undefined,
    code: typeof candidate.code === "string" ? candidate.code : undefined,
  };
}
