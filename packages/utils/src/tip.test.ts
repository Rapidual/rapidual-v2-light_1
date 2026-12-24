import { describe, it, expect } from "vitest";
import {
  validateTip,
  tipIdempotencyKey,
  planTipCharge,
  classifyStripeTipError,
  laundryChargeIdempotencyKey,
  planBagCharge,
  chargedTipCents,
  isTipPending,
  type TipIntentView,
} from "./charges.ts";

const saved = "pm_card";

function intent(over: Partial<TipIntentView> = {}): TipIntentView {
  return { id: "pi_tip", status: "requires_confirmation", amount: 500, clientSecret: "sec", ...over };
}

describe("validateTip", () => {
  it("skips zero, accepts the inclusive bounds, and rejects everything else", () => {
    expect(validateTip(0)).toEqual({ ok: true, action: "skip" });
    expect(validateTip(49).ok).toBe(false);
    expect(validateTip(50)).toEqual({ ok: true, action: "charge", cents: 50 });
    expect(validateTip(20000)).toEqual({ ok: true, action: "charge", cents: 20000 });
    expect(validateTip(20001).ok).toBe(false);
    expect(validateTip(50.5).ok).toBe(false);
    expect(validateTip("500").ok).toBe(false);
    expect(validateTip(Number.NaN).ok).toBe(false);
    expect(validateTip(-1).ok).toBe(false);
    expect(validateTip(null).ok).toBe(false);
  });
});

describe("driver tip status", () => {
  it("pays only a charged tip, and a decline is not left pending", () => {
    expect(chargedTipCents("charged", 500)).toBe(500);
    expect(chargedTipCents("pending", 500)).toBe(0);
    expect(chargedTipCents("failed", 0)).toBe(0);
    expect(chargedTipCents("none", 0)).toBe(0);
    expect(isTipPending("pending")).toBe(true);
    expect(isTipPending("failed")).toBe(false);
  });
});

describe("planTipCharge", () => {
  const base = {
    orderId: "ord_1",
    requestedCents: 500,
    stage: "delivered",
    paid: true,
    tipCents: 0,
    paymentMethodId: saved,
    existing: null,
  };

  it("creates one intent per order and amount", () => {
    const plan = planTipCharge(base);
    expect(plan).toEqual({
      action: "create",
      idempotencyKey: "tip-ord_1-500",
      cancelPaymentIntentId: null,
    });
    expect(tipIdempotencyKey("ord_1", 500)).toBe("tip-ord_1-500");
    expect(tipIdempotencyKey("ord_1", 300)).not.toBe(tipIdempotencyKey("ord_1", 500));
  });

  it("refuses a second tip after one is recorded or a PaymentIntent has succeeded", () => {
    expect(planTipCharge({ ...base, tipCents: 500 }).action).toBe("already_tipped");
    expect(planTipCharge({ ...base, requestedCents: 300, tipCents: 500 }).action).toBe("already_tipped");
    const succeeded = planTipCharge({
      ...base,
      requestedCents: 300,
      existing: intent({ status: "succeeded", amount: 500 }),
    });
    expect(succeeded).toEqual({ action: "already_tipped", amountCents: 500, paymentIntentId: "pi_tip" });
  });

  it("reuses an open intent and cancels it when the amount changes", () => {
    expect(planTipCharge({ ...base, existing: intent() })).toEqual({
      action: "confirm_existing",
      paymentIntentId: "pi_tip",
    });
    expect(
      planTipCharge({ ...base, existing: intent({ status: "requires_action" }) }),
    ).toMatchObject({ action: "authenticate", paymentIntentId: "pi_tip" });
    const changed = planTipCharge({
      ...base,
      requestedCents: 300,
      existing: intent({ status: "requires_confirmation", amount: 500 }),
    });
    expect(changed).toEqual({
      action: "create",
      idempotencyKey: "tip-ord_1-300",
      cancelPaymentIntentId: "pi_tip",
    });
  });

  it("does not start a charge before delivery, payment, or a saved card", () => {
    expect(planTipCharge({ ...base, stage: "scheduled" }).action).toBe("not_delivered");
    expect(planTipCharge({ ...base, paid: false }).action).toBe("unpaid");
    expect(planTipCharge({ ...base, paymentMethodId: null }).action).toBe("no_card");
    expect(planTipCharge({ ...base, existing: intent({ status: "processing" }) }).action).toBe("pending");
  });
});

describe("classifyStripeTipError", () => {
  it("separates bank verification, a decline, and a network failure", () => {
    expect(classifyStripeTipError({ code: "authentication_required" })).toBe("authentication_required");
    expect(classifyStripeTipError({ paymentIntentStatus: "requires_action" })).toBe("authentication_required");
    expect(classifyStripeTipError({ type: "StripeCardError", code: "card_declined", paymentIntentStatus: "requires_payment_method" })).toBe("declined");
    expect(classifyStripeTipError({ type: "StripeConnectionError" })).toBe("network");
    expect(classifyStripeTipError({ type: "StripeAPIError", statusCode: 500 })).toBe("network");
  });
});

describe("planBagCharge", () => {
  const bag = {
    orderId: "ord_1",
    bagCount: 3,
    amountCents: 1800,
    promoCode: null as string | null,
    paymentMethodId: "pm_1",
    rush: false,
    storedBagCount: 3,
    paid: false,
    existing: null,
  };

  it("uses the shared key, stable across retries, with no attempt counter", () => {
    const key = laundryChargeIdempotencyKey({
      orderId: "ord_1",
      bagCount: 3,
      rush: false,
      promoCode: null,
      paymentMethodId: "pm_1",
    });
    expect(key).toBe("laundry-ord_1");
    expect(key).toBe(laundryChargeIdempotencyKey({
      orderId: "ord_1",
      bagCount: 8,
      rush: true,
      promoCode: "welcome15",
      paymentMethodId: "pm_other",
    }));
    expect(key).not.toMatch(/attempt|retry/i);
  });

  it("confirms the open intent when the amount matches and cancels it on a recount", () => {
    expect(planBagCharge(bag)).toMatchObject({ action: "create", cancelPaymentIntentId: null });
    expect(
      planBagCharge({ ...bag, existing: { id: "pi_bag", status: "requires_confirmation", amount: 1800 } }),
    ).toEqual({ action: "confirm_existing", paymentIntentId: "pi_bag" });
    expect(
      planBagCharge({
        ...bag,
        bagCount: 4,
        amountCents: 2200,
        existing: { id: "pi_bag", status: "requires_confirmation", amount: 1800 },
      }),
    ).toMatchObject({ action: "create", cancelPaymentIntentId: "pi_bag" });
    expect(
      planBagCharge({
        ...bag,
        bagCount: 4,
        amountCents: 2200,
        storedBagCount: 2,
        holdsEnabled: true,
        existing: { id: "pi_3ds", status: "requires_action", amount: 1200 },
      }),
    ).toEqual({ action: "authenticate", paymentIntentId: "pi_3ds" });
    expect(
      planBagCharge({
        ...bag,
        bagCount: 4,
        amountCents: 2200,
        storedBagCount: 2,
        existing: { id: "pi_3ds", status: "requires_action", amount: 1200, errorCode: "authentication_required" },
      }),
    ).toMatchObject({ action: "create", cancelPaymentIntentId: "pi_3ds" });
  });

  it("does not open a second charge after the first one succeeded", () => {
    expect(
      planBagCharge({
        ...bag,
        bagCount: 4,
        storedBagCount: 3,
        existing: { id: "pi_bag", status: "succeeded", amount: 1800 },
      }).action,
    ).toBe("reject_recount");
    expect(
      planBagCharge({ ...bag, paid: true, existing: { id: "pi_bag", status: "succeeded", amount: 1800 } }).action,
    ).toBe("already_charged");
    expect(
      planBagCharge({ ...bag, existing: { id: "pi_bag", status: "processing", amount: 1800 } }).action,
    ).toBe("pending");
  });
});
