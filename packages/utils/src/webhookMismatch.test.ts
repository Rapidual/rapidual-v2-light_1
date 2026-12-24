import { describe, expect, it } from "vitest";
import type { ExpectedOrderPayment, StripeChargeView } from "./billing.ts";
import {
  autoAckNote,
  canceledRetailRefundKey,
  classifySucceededCharge,
  applyRetrievedRefund,
  existingCanceledRefund,
  isChargeAlreadyRefunded,
  isRefundPermissionError,
  normalizeRefundStatus,
  refundCanceledRetailCharge,
  shouldRefundCanceledRetail,
} from "./webhookMismatch.ts";

function view(overrides: Partial<StripeChargeView> = {}): StripeChargeView {
  return {
    id: "pi_stored",
    amount: 1800,
    amountReceived: 1800,
    currency: "usd",
    customerId: "cus_owner",
    metadata: { kind: "bags", order_id: "ord_1", user_id: "user_1" },
    ...overrides,
  };
}

function expected(overrides: Partial<ExpectedOrderPayment> = {}): ExpectedOrderPayment {
  return {
    orderId: "ord_1",
    userId: "user_1",
    expectedAmountCents: 1800,
    paymentIntentId: "pi_stored",
    stripeCustomerId: "cus_owner",
    alreadySettled: false,
    ...overrides,
  };
}

describe("classifySucceededCharge", () => {
  it("W1 settles a matching charge and does not call it a mismatch", () => {
    expect(classifySucceededCharge({
      kind: "bags",
      orderId: "ord_1",
      view: view(),
      expected: expected(),
    }).action).toBe("settle");
  });

  it("W2 records an amount mismatch and does not settle", () => {
    const result = classifySucceededCharge({
      kind: "bags",
      orderId: "ord_1",
      view: view({ amount: 1552, amountReceived: 1552 }),
      expected: expected(),
    });
    expect(result).toMatchObject({
      action: "mismatch",
      reason: "Charge amount does not match the order",
      expectedAmountCents: 1800,
    });
  });

  it("W3 records an amount_received mismatch", () => {
    const result = classifySucceededCharge({
      kind: "cart",
      orderId: "ord_1",
      view: view({ amountReceived: 100, metadata: { kind: "cart", retail_order_id: "ord_1", user_id: "user_1" } }),
      expected: expected(),
    });
    expect(result.reason).toBe("Amount received does not match the order");
  });

  it("W4 records a currency mismatch", () => {
    const result = classifySucceededCharge({
      kind: "bags",
      orderId: "ord_1",
      view: view({ currency: "eur" }),
      expected: expected(),
    });
    expect(result.reason).toBe("Unexpected currency");
  });

  it("W5 records an unknown order", () => {
    const result = classifySucceededCharge({
      kind: "bags",
      orderId: "ord_missing",
      view: view(),
      expected: null,
    });
    expect(result).toMatchObject({ action: "mismatch", reason: "Order not found", orderId: "ord_missing" });
  });

  it("W6 records a PaymentIntent id mismatch", () => {
    const result = classifySucceededCharge({
      kind: "tip",
      orderId: "ord_1",
      view: view({ id: "pi_other", amount: 500, amountReceived: 500, metadata: { kind: "tip", order_id: "ord_1", user_id: "user_1" } }),
      expected: expected({ expectedAmountCents: 500, paymentIntentId: "pi_stored" }),
    });
    expect(result.reason).toBe("PaymentIntent does not match the one stored for this order");
  });

  it("W7 records a customer mismatch", () => {
    const result = classifySucceededCharge({
      kind: "bags",
      orderId: "ord_1",
      view: view({ customerId: "cus_other" }),
      expected: expected(),
    });
    expect(result.reason).toBe("Charge customer does not match the order's Stripe customer");
  });

  it("W8 records a cart event with no retail order id", () => {
    const result = classifySucceededCharge({
      kind: "cart",
      orderId: null,
      view: view({ metadata: { kind: "cart" } }),
      expected: null,
    });
    expect(result).toMatchObject({ action: "mismatch", kind: "cart", reason: "Missing retail order id" });
  });

  it("does not open a mismatch row for an already settled charge", () => {
    expect(classifySucceededCharge({
      kind: "bags",
      orderId: "ord_1",
      view: view(),
      expected: expected({ alreadySettled: true }),
    }).action).toBe("already_settled");
  });

  it("records an unknown payment kind instead of settling", () => {
    const result = classifySucceededCharge({
      kind: "subscription",
      orderId: "ord_1",
      view: view({ metadata: { kind: "subscription", order_id: "ord_1" } }),
      expected: expected(),
    });
    expect(result).toMatchObject({ action: "mismatch", kind: "unknown", reason: "Unknown payment kind" });
  });

  it("records a mismatch when a paid cart charge arrives for a canceled order", () => {
    const result = classifySucceededCharge({
      kind: "cart",
      orderId: "ord_1",
      view: view({ id: "pi_captured", metadata: { kind: "cart", retail_order_id: "ord_1", user_id: "user_1" } }),
      expected: { ...expected(), blocked: true },
    });
    expect(result).toMatchObject({ action: "mismatch", reason: "Retail order is canceled" });
    expect(shouldRefundCanceledRetail(result.kind, result.reason)).toBe(true);
    expect(canceledRetailRefundKey("pi_captured")).toBe("refund-canceled:pi_captured");
  });
});

describe("refundCanceledRetailCharge", () => {
  it("issues one full refund when two webhooks race", async () => {
    const stored = new Map<string, { id: string }>();
    let creates = 0;
    const createRefund = (idempotencyKey: string) => {
      const existing = stored.get(idempotencyKey);
      if (existing) return Promise.resolve(existing);
      creates += 1;
      const refund = { id: "re_once", status: "succeeded" };
      stored.set(idempotencyKey, refund);
      return Promise.resolve(refund);
    };
    const [first, second] = await Promise.all([
      refundCanceledRetailCharge(createRefund, "pi_captured"),
      refundCanceledRetailCharge(createRefund, "pi_captured"),
    ]);
    expect(first).toEqual({ id: "re_once", status: "succeeded", amount: null });
    expect(second.id).toBe(first.id);
    expect(creates).toBe(1);
    expect(stored.size).toBe(1);
    expect(autoAckNote(first.id)).toBe("auto: refund succeeded re_once");
  });

  it("treats an already-refunded charge as the existing refund", () => {
    const already = Object.assign(new Error("Charge ch_1 has already been refunded"), { code: "charge_already_refunded" });
    expect(isChargeAlreadyRefunded(already)).toBe(true);
    expect(isChargeAlreadyRefunded(new Error("network down"))).toBe(false);
    expect(existingCanceledRefund([{ id: "re_old", status: "succeeded" }])).toEqual({
      id: "re_old",
      status: "succeeded",
      amount: null,
    });
    expect(existingCanceledRefund([])).toBeNull();
    expect(normalizeRefundStatus("pending")).toBe("pending");
    expect(normalizeRefundStatus("canceled")).toBe("failed");
  });

  it("uses the retrieved refund, not the event snapshot", () => {
    const failedNow = applyRetrievedRefund({
      eventStatus: "succeeded",
      retrieved: {
        status: "failed",
        amount: 500,
        metadata: { rapidual_auto_refund: "canceled-order", rapidual_kind: "cart", rapidual_captured_cents: "500" },
      },
      capturedCents: 500,
    });
    expect(failedNow.ack).toBe(false);
    expect(failedNow.status).toBe("failed");
    expect(failedNow.retry).toBe(false);

    const partial = applyRetrievedRefund({
      eventStatus: "succeeded",
      retrieved: {
        status: "succeeded",
        amount: 100,
        metadata: { rapidual_auto_refund: "canceled-order", rapidual_kind: "cart", rapidual_captured_cents: "500" },
      },
      capturedCents: 500,
    });
    expect(partial.ack).toBe(false);

    const goodwill = applyRetrievedRefund({
      eventStatus: "succeeded",
      retrieved: { status: "succeeded", amount: 100, metadata: {} },
      capturedCents: 500,
    });
    expect(goodwill.ours).toBe(false);
    expect(goodwill.ack).toBe(false);

    const full = applyRetrievedRefund({
      eventStatus: "failed",
      retrieved: {
        status: "succeeded",
        amount: 500,
        metadata: { rapidual_auto_refund: "canceled-order", rapidual_kind: "cart", rapidual_captured_cents: "500" },
      },
      capturedCents: 500,
    });
    expect(full.ack).toBe(true);
    expect(full.status).toBe("succeeded");

    expect(applyRetrievedRefund({ eventStatus: "succeeded", retrieved: null, capturedCents: 500 }).retry).toBe(true);
  });

  it("recognizes a restricted key that cannot write refunds", () => {
    expect(isRefundPermissionError(Object.assign(new Error("no"), { code: "more_permissions_required" }))).toBe(true);
    expect(isRefundPermissionError(new Error("This API key does not have the required refunds:write permission"))).toBe(true);
    expect(isRefundPermissionError(new Error("card declined"))).toBe(false);
  });
});
