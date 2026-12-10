import { describe, it, expect } from "vitest";
import {
  DEFAULT_LAUNDRY_PAYMENT,
  laundryRetryDue,
  parseLaundryPaymentConfig,
  paymentNeededNotice,
  planLaundryRetry,
  unpaidChargeBlocksBooking,
} from "./charges";

const hour = 60 * 60 * 1000;

const base = {
  orderId: "ord_1",
  bagCount: 3,
  amountCents: 1800,
  promoCode: null as string | null,
  paymentMethodId: "pm_old",
  rush: false,
  storedBagCount: 3,
  paid: false,
  cardUpdated: false,
};

describe("laundry retry", () => {
  it("confirms the open charge after a decline, then does not charge again once it succeeds", () => {
    const declined = planLaundryRetry({
      ...base,
      existing: { id: "pi_1", status: "requires_payment_method", amount: 1800 },
    });
    expect(declined).toEqual({ action: "confirm_existing", paymentIntentId: "pi_1" });

    const paid = planLaundryRetry({
      ...base,
      paid: true,
      existing: { id: "pi_1", status: "succeeded", amount: 1800 },
    });
    expect(paid.action).toBe("already_charged");
    if (paid.action === "already_charged") expect(paid.paymentIntentId).toBe("pi_1");
  });

  it("cancels the declined charge after a card update, then stops once the replacement succeeds", () => {
    const updated = planLaundryRetry({
      ...base,
      paymentMethodId: "pm_new",
      cardUpdated: true,
      existing: { id: "pi_1", status: "requires_payment_method", amount: 1800 },
    });
    expect(updated.action).toBe("create");
    if (updated.action !== "create") return;
    expect(updated.cancelPaymentIntentId).toBe("pi_1");
    expect(updated.idempotencyKey).toBe("laundry-ord_1-3-std-none-pm_new");

    const paid = planLaundryRetry({
      ...base,
      paid: true,
      paymentMethodId: "pm_new",
      cardUpdated: true,
      existing: { id: "pi_2", status: "succeeded", amount: 1800 },
    });
    expect(paid.action).toBe("already_charged");
  });

  it("sends bank verification back to the customer instead of charging off-session again", () => {
    const plan = planLaundryRetry({
      ...base,
      existing: { id: "pi_3ds", status: "requires_action", amount: 1800 },
    });
    expect(plan).toEqual({ action: "needs_authentication", paymentIntentId: "pi_3ds" });
  });
});

describe("laundry payment config", () => {
  it("defaults the retry slots and the booking block", () => {
    expect(parseLaundryPaymentConfig(null)).toEqual(DEFAULT_LAUNDRY_PAYMENT);
    expect(DEFAULT_LAUNDRY_PAYMENT.retryAfterHours).toEqual([1, 24, 72]);
    expect(DEFAULT_LAUNDRY_PAYMENT.blockBookingWhenUnpaid).toBe(true);
    const parsed = parseLaundryPaymentConfig({ retry_after_hours: [2, 48], block_booking_when_unpaid: false });
    expect(parsed).toEqual({ retryAfterHours: [2, 48], blockBookingWhenUnpaid: false });
  });

  it("blocks another booking only when the flag is on and a counted charge is unpaid", () => {
    expect(unpaidChargeBlocksBooking(DEFAULT_LAUNDRY_PAYMENT, true)).toBe(true);
    expect(unpaidChargeBlocksBooking(DEFAULT_LAUNDRY_PAYMENT, false)).toBe(false);
    expect(unpaidChargeBlocksBooking({ ...DEFAULT_LAUNDRY_PAYMENT, blockBookingWhenUnpaid: false }, true)).toBe(false);
  });

  it("is due at 1h, 24h, and 72h from the first failure and then stops", () => {
    const schedule = [1, 24, 72];
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: hour - 1, attemptsUsed: 0, retryAfterHours: schedule })).toBe(false);
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: hour, attemptsUsed: 0, retryAfterHours: schedule })).toBe(true);
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: 24 * hour, attemptsUsed: 1, retryAfterHours: schedule })).toBe(true);
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: 72 * hour, attemptsUsed: 2, retryAfterHours: schedule })).toBe(true);
    expect(laundryRetryDue({ failedAtMs: 0, nowMs: 1000 * hour, attemptsUsed: 3, retryAfterHours: schedule })).toBe(false);
  });

  it("points the payment notice at the order", () => {
    expect(paymentNeededNotice("ord_9", 1800)).toEqual({
      title: "Payment needed",
      body: "We couldn't charge $18.00. Your laundry is still coming back.",
      url: "/orders/ord_9",
    });
  });
});
