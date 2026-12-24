import { applyPaymentSheetError, paymentSheetFailure } from "../src/lib/cartCharge";
import { checkoutAttemptIdForCart, resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";
import { retailActivityItem } from "../src/lib/retailActivity";

const MILK = { productId: "wm1", retailerId: "walmart", name: "Whole Milk, 1 gal", qty: 2, unitPriceCents: 348 };
const SWEPT = "payment_method could not be updated because it has a status of canceled";
const RAW = "No such payment_intent: pi_123_secret_abc";
const NOW = Date.parse("2026-12-10T20:00:00.000Z");

function retail(status: string, createdAt: string) {
  return retailActivityItem({
    id: "ord_1",
    status,
    subtotalCents: 696,
    createdAt,
    lines: [{ productId: "wm1", retailerId: "walmart", qty: 2 }], storeName: null,
  });
}

beforeEach(() => {
  resetCheckoutAttemptForTests();
});

describe("swept PaymentIntent errors", () => {
  it("maps a canceled PaymentIntent, and any raw Stripe error, to friendly copy", () => {
    expect(paymentSheetFailure({ code: "Failed", message: SWEPT })).toBe("Your checkout timed out. Tap to try again.");
    expect(paymentSheetFailure({ code: "payment_intent_unexpected_state", message: SWEPT })).not.toMatch(/payment_method|status of canceled/i);
    expect(paymentSheetFailure({ code: "api_error", message: RAW })).toBe("We couldn't confirm this payment. Check Orders before you try again.");
    expect(paymentSheetFailure({ message: RAW })).not.toContain("pi_");
    expect(paymentSheetFailure({ message: RAW })).not.toContain("secret");
    expect(paymentSheetFailure({ code: "Canceled", message: "The payment has been canceled" })).toBe("Payment canceled.");
  });

  it("keeps the checkoutAttemptId after a swept sheet error", () => {
    const first = checkoutAttemptIdForCart([MILK]);
    const result = applyPaymentSheetError({ code: "Failed", message: SWEPT });
    expect(result.finished).toBe(false);
    expect(result.message).toBe("Your checkout timed out. Tap to try again.");
    expect(checkoutAttemptIdForCart([MILK])).toBe(first);
  });
});

describe("retail activity after an abandoned cart", () => {
  it("maps a canceled order to a past canceled row, not upcoming", () => {
    const row = retail("canceled", "2026-12-10T19:00:00.000Z");
    expect(row).not.toBeNull();
    expect(row?.status).toBe("canceled");
    expect(row?.status).not.toBe("upcoming");
    expect(row?.subtitle).toBe("2 items · Canceled");
    expect(row?.subtitle).not.toMatch(/pending payment/i);
  });

  it("keeps pending_payment visible until the server marks the order canceled", () => {
    const stale = new Date(NOW - 31 * 60 * 1000).toISOString();
    const fresh = new Date(NOW - 5 * 60 * 1000).toISOString();
    expect(retail("pending_payment", stale)?.status).toBe("upcoming");
    expect(retail("pending_payment", fresh)?.subtitle).toMatch(/Pending payment/);
  });

  it("keeps a paid or in-progress marketplace order", () => {
    expect(retail("paid", "2026-12-01T00:00:00.000Z")?.status).toBe("upcoming");
    expect(retail("out_for_delivery", "2026-12-01T00:00:00.000Z")?.status).toBe("in_progress");
    expect(retail("delivered", "2026-12-01T00:00:00.000Z")?.status).toBe("completed");
    expect(retail("delivered", "2026-12-01T00:00:00.000Z")?.subtitle).toBe("2 items · Delivered");
  });
});
