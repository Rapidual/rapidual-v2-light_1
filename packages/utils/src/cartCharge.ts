/** Stable for one retail order, so a retry of that order does not open a second PaymentIntent. */
export function cartPaymentIntentKey(orderId: string): string {
  return `cart-pi:${orderId}`;
}

export const CART_PAYMENT_FAILED = {
  code: "cart_payment_failed",
  message: "We couldn't start the payment. Try again.",
} as const;

export const CART_PAYMENT_UNKNOWN = {
  code: "cart_payment_unknown",
  message: "We couldn't confirm the payment. Try again.",
} as const;

/** Timeout and 5xx may have created the PaymentIntent. A 4xx, card error, or anything else did not. */
export function stripeFailureKind(error: unknown): "ambiguous" | "definite" {
  if (!error || typeof error !== "object") {
    if (error instanceof Error && /timeout|timed out/i.test(`${error.name} ${error.message}`)) return "ambiguous";
    return "definite";
  }
  const body = error as { statusCode?: unknown; type?: unknown; code?: unknown; message?: unknown };
  if (typeof body.statusCode === "number" && body.statusCode >= 500) return "ambiguous";
  if (typeof body.statusCode === "number" && body.statusCode >= 400) return "definite";
  const kind = `${typeof body.type === "string" ? body.type : ""} ${typeof body.code === "string" ? body.code : ""}`.toLowerCase();
  if (/timeout|connection|api_error|api_connection/.test(kind)) return "ambiguous";
  if (typeof body.message === "string" && /timeout|timed out/i.test(body.message)) return "ambiguous";
  return "definite";
}

/** Only a still-pending order can be canceled. A webhook that already marked it paid wins. */
export function cancelIfStillPending(status: string): "canceled" | null {
  if (status !== "pending_payment") return null;
  return "canceled";
}

export type CartPaymentResult =
  | { ok: true; paymentIntentId: string; clientSecret: string; idempotencyKey: string }
  | { ok: false; code: string; message: string; idempotencyKey: string; voided: boolean };

export async function startCartPayment(args: {
  orderId: string;
  amountCents: number;
  ensureCustomer: () => Promise<string>;
  createPaymentIntent: (input: {
    idempotencyKey: string;
    customerId: string;
    amountCents: number;
  }) => Promise<{ id: string; clientSecret: string | null }>;
  readStatus: () => Promise<string>;
  cancelIfPending: (reason: string) => Promise<{ updated: boolean; error: string | null }>;
  report: (event: { code: string; reason: string }) => void;
}): Promise<CartPaymentResult> {
  const idempotencyKey = cartPaymentIntentKey(args.orderId);

  const voidPending = async (reason: string): Promise<boolean> => {
    const status = await args.readStatus();
    if (cancelIfStillPending(status) !== "canceled") return false;
    const result = await args.cancelIfPending(reason);
    if (result.error) args.report({ code: "cart_void_failed", reason: result.error });
    return result.updated;
  };

  let customerId: string;
  try {
    customerId = await args.ensureCustomer();
  } catch {
    const voided = await voidPending("customer_create_failed");
    return { ok: false, ...CART_PAYMENT_FAILED, idempotencyKey, voided };
  }

  try {
    const intent = await args.createPaymentIntent({
      idempotencyKey,
      customerId,
      amountCents: args.amountCents,
    });
    if (!intent.id || !intent.clientSecret) {
      const voided = await voidPending("payment_intent_missing");
      return { ok: false, ...CART_PAYMENT_FAILED, idempotencyKey, voided };
    }
    return { ok: true, paymentIntentId: intent.id, clientSecret: intent.clientSecret, idempotencyKey };
  } catch (error) {
    if (stripeFailureKind(error) === "ambiguous") {
      return { ok: false, ...CART_PAYMENT_UNKNOWN, idempotencyKey, voided: false };
    }
    const voided = await voidPending("payment_intent_rejected");
    return { ok: false, ...CART_PAYMENT_FAILED, idempotencyKey, voided };
  }
}
