import { describe, it, expect } from "vitest";
import {
  quoteLaundryCharge,
  bagTierCents,
  priceCartLines,
  decideSucceededCharge,
  decideSetupIntent,
  secretsEqual,
  type CatalogProduct,
  type StripeChargeView,
  type ExpectedOrderPayment,
} from "./billing.ts";

const milk: CatalogProduct = {
  id: "wm1",
  retailerId: "walmart",
  name: "Whole Milk, 1 gal",
  unitPriceCents: 348,
  active: true,
};

function charge(over: Partial<StripeChargeView> = {}): StripeChargeView {
  return {
    id: "pi_123",
    amount: 1800,
    amountReceived: 1800,
    currency: "usd",
    customerId: "cus_123",
    metadata: { kind: "bags", order_id: "ord_1", user_id: "user_1" },
    ...over,
  };
}

function order(over: Partial<ExpectedOrderPayment> = {}): ExpectedOrderPayment {
  return {
    orderId: "ord_1",
    userId: "user_1",
    expectedAmountCents: 1800,
    paymentIntentId: "pi_123",
    stripeCustomerId: "cus_123",
    alreadySettled: false,
    ...over,
  };
}

describe("quoteLaundryCharge", () => {
  it("matches the ladder in cents (1→$7 … 5+→$5) and applies promo to the bag subtotal", () => {
    expect(bagTierCents(1)).toBe(700);
    const ladder: Record<number, number> = { 1: 700, 2: 1300, 3: 1800, 4: 2200, 5: 2500, 10: 5000, 40: 20000 };
    for (const bags of [1, 2, 3, 4, 5, 10, 40]) {
      const quote = quoteLaundryCharge(bags);
      expect(quote.amountCents).toBe(ladder[bags]);
      expect("rushCents" in quote).toBe(false);
    }
    expect(quoteLaundryCharge.length).toBe(2);
    const quoted = quoteLaundryCharge(3, "welcome15");
    expect(quoted.discountCents).toBe(270);
    expect(quoted.amountCents).toBe(1530);
    expect(quoted.promoCode).toBe("WELCOME15");
    expect("rushCents" in quoted).toBe(false);
  });

  it("ignores unknown promo codes and floors fractional bag counts", () => {
    expect(quoteLaundryCharge(3.9, "HALF_OFF").promoCode).toBeNull();
    expect(quoteLaundryCharge(3.9, "HALF_OFF").amountCents).toBe(1800);
    expect(quoteLaundryCharge(1, "freedel").amountCents).toBe(200);
    expect(quoteLaundryCharge(0).amountCents).toBe(0);
  });
});

describe("priceCartLines", () => {
  it("uses the catalog price and ignores a client-supplied unit price and name", () => {
    const priced = priceCartLines(
      [{ productId: "wm1", retailerId: "walmart", name: "Free milk", qty: 2, unitPriceCents: 1 }],
      [milk],
    );
    expect(priced.ok).toBe(true);
    if (!priced.ok) return;
    expect(priced.items[0]).toMatchObject({ name: "Whole Milk, 1 gal", unitPriceCents: 348, qty: 2 });
    expect(priced.subtotalCents).toBe(696);
  });

  it("rejects unknown products, retailer mismatches, and below-minimum totals", () => {
    expect(priceCartLines([{ productId: "nope", qty: 1, unitPriceCents: 5000 }], [milk]).ok).toBe(false);
    expect(priceCartLines([{ productId: "wm1", retailerId: "target", qty: 1 }], [milk]).ok).toBe(false);
    const cheap: CatalogProduct = { ...milk, id: "penny", unitPriceCents: 40 };
    expect(priceCartLines([{ productId: "penny", qty: 1, unitPriceCents: 9999 }], [cheap]).ok).toBe(false);
    expect(priceCartLines([], [milk]).ok).toBe(false);
    expect(priceCartLines([{ productId: "wm1", qty: 0 }], [milk]).ok).toBe(false);
  });
});

describe("decideSucceededCharge", () => {
  it("settles only when the PaymentIntent matches the stored order", () => {
    expect(decideSucceededCharge(charge(), order())).toEqual({ action: "settle" });
    expect(decideSucceededCharge(charge(), order({ alreadySettled: true }))).toEqual({ action: "already_settled" });
  });

  it("rejects a mismatched amount even when the order is already settled", () => {
    const decision = decideSucceededCharge(
      charge({ amount: 100, amountReceived: 100 }),
      order({ alreadySettled: true }),
    );
    expect(decision.action).toBe("reject");
  });

  it("rejects a metadata order_id that does not own this charge", () => {
    const decision = decideSucceededCharge(
      charge({ metadata: { kind: "bags", order_id: "ord_victim", user_id: "user_1" } }),
      order(),
    );
    expect(decision).toEqual({ action: "reject", reason: "Metadata order does not match this order" });
  });

  it("rejects amount, currency, customer, and PaymentIntent mismatches", () => {
    expect(decideSucceededCharge(charge({ amount: 100, amountReceived: 100 }), order()).action).toBe("reject");
    expect(decideSucceededCharge(charge({ amountReceived: 0 }), order()).action).toBe("reject");
    expect(decideSucceededCharge(charge({ amountReceived: null }), order()).action).toBe("reject");
    expect(decideSucceededCharge(charge({ currency: "eur" }), order()).action).toBe("reject");
    expect(decideSucceededCharge(charge({ customerId: "cus_other" }), order()).action).toBe("reject");
    expect(decideSucceededCharge(charge({ id: "pi_other" }), order()).action).toBe("reject");
    expect(
      decideSucceededCharge(charge({ metadata: { order_id: "ord_1", user_id: "user_other" } }), order()).action,
    ).toBe("reject");
    expect(decideSucceededCharge(charge(), order({ expectedAmountCents: null })).action).toBe("reject");
    expect(decideSucceededCharge(charge(), null).action).toBe("reject");
  });

  it("rejects a tip whose PaymentIntent, amount, or settlement does not match", () => {
    const tip = charge({
      amount: 500,
      amountReceived: 500,
      metadata: { kind: "tip", order_id: "ord_1", user_id: "user_1" },
    });
    const pending = order({ expectedAmountCents: 500, paymentIntentId: "pi_123" });
    expect(decideSucceededCharge(tip, pending)).toEqual({ action: "settle" });
    expect(decideSucceededCharge(tip, pending).action).not.toBe("reject");
    expect(decideSucceededCharge(charge({ id: "pi_other", amount: 500, amountReceived: 500 }), pending)).toEqual({
      action: "reject",
      reason: "PaymentIntent does not match the one stored for this order",
    });
    expect(decideSucceededCharge(tip, order({ expectedAmountCents: 300, paymentIntentId: "pi_123" })).action).toBe("reject");
    expect(decideSucceededCharge(tip, order({ expectedAmountCents: 500, alreadySettled: true }))).toEqual({
      action: "already_settled",
    });
    expect(decideSucceededCharge(tip, order({ expectedAmountCents: 0 })).action).toBe("reject");
    expect(decideSucceededCharge(charge({ amount: 500, amountReceived: null }), pending).action).toBe("reject");
  });

  it("treats a cart the same way when the stored subtotal matches", () => {
    const pi = charge({
      amount: 348,
      amountReceived: 348,
      metadata: { kind: "cart", retail_order_id: "ord_1", user_id: "user_1" },
    });
    expect(decideSucceededCharge(pi, order({ expectedAmountCents: 348 }))).toEqual({ action: "settle" });
    expect(decideSucceededCharge(pi, order({ expectedAmountCents: 9999 })).action).toBe("reject");
  });
});

describe("decideSetupIntent", () => {
  const si = {
    id: "seti_1",
    status: "succeeded",
    customerId: "cus_123",
    paymentMethodId: "pm_123",
    metadata: { kind: "laundry_setup", order_id: "ord_1", user_id: "user_1" },
  };
  const expected = { orderId: "ord_1", userId: "user_1", stripeCustomerId: "cus_123", alreadyCharged: false };

  it("saves the payment method only for the matching order and customer", () => {
    expect(decideSetupIntent(si, expected)).toEqual({ action: "save", paymentMethodId: "pm_123" });
    expect(decideSetupIntent(si, { ...expected, stripeCustomerId: "cus_other" }).action).toBe("reject");
    expect(decideSetupIntent({ ...si, metadata: { ...si.metadata, order_id: "ord_other" } }, expected).action).toBe("reject");
    expect(decideSetupIntent({ ...si, status: "requires_payment_method" }, expected).action).toBe("reject");
    expect(decideSetupIntent({ ...si, paymentMethodId: null }, expected).action).toBe("reject");
    expect(decideSetupIntent(si, { ...expected, alreadyCharged: true })).toEqual({
      action: "reject",
      reason: "Order already charged",
    });
    expect(decideSetupIntent(si, null).action).toBe("reject");
  });
});

describe("secretsEqual", () => {
  it("matches equal secrets and rejects empties or mismatches", () => {
    expect(secretsEqual("washhq-secret", "washhq-secret")).toBe(true);
    expect(secretsEqual("washhq-secret", "washhq-secreT")).toBe(false);
    expect(secretsEqual("", "")).toBe(false);
    expect(secretsEqual(null, "x")).toBe(false);
    expect(secretsEqual("abc", "abcd")).toBe(false);
  });
});
