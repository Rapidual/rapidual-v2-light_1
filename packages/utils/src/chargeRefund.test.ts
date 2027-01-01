import { describe, expect, it } from "vitest";
import {
  applyOrderRefundEvent,
  laundryStatusAfterRefund,
  paidStatusAfterRefund,
  refundStatusFor,
  type ChargeRefundIo,
  type ChargeRefundView,
  type RecordedOrderRefund,
} from "./chargeRefund.ts";
import { deliverStripeEvent, type HandlerResult, type StripeEventGate } from "./stripeEvents.ts";

const CHARGE = "ch_laundry_1";
const INTENT = "pi_laundry_1";

function memoryIo(start: ChargeRefundView, kind: "laundry" | "cart" | "shop" = "laundry") {
  const charges = new Map<string, ChargeRefundView>([[start.id, { ...start }]]);
  const orders = new Map<string, { amountRefunded: number; refundStatus: string; paymentStatus: string; writes: number }>();
  const errors: { message: string; context: Record<string, string> }[] = [];
  const known = new Set<string>([INTENT]);
  let retrieveFails = false;

  const io: ChargeRefundIo = {
    async retrieveCharge(id) {
      if (retrieveFails) throw new Error("stripe retrieve failed");
      const charge = charges.get(id);
      if (!charge) throw new Error("missing charge");
      return { ...charge };
    },
    async retrievePaymentIntent(id) {
      return { id, latestChargeId: CHARGE };
    },
    async retrieveRefund(id) {
      return { id, paymentIntentId: INTENT, chargeId: CHARGE };
    },
    async recordRefund(intent, amountRefunded, chargeAmount) {
      if (!known.has(intent)) return { outcome: "unknown" };
      if (amountRefunded > chargeAmount) {
        return { outcome: "over_refund", amountRefunded, refundStatus: "full" };
      }
      const refundStatus = refundStatusFor(amountRefunded, chargeAmount);
      const current = orders.get(intent) ?? { amountRefunded: 0, refundStatus: "none", paymentStatus: "paid", writes: 0 };
      const paymentStatus = (kind === "laundry"
        ? laundryStatusAfterRefund(current.paymentStatus, refundStatus)
        : paidStatusAfterRefund(current.paymentStatus, refundStatus)) ?? current.paymentStatus;
      const next = {
        amountRefunded,
        refundStatus,
        paymentStatus,
        writes: current.writes + (current.amountRefunded === amountRefunded && current.refundStatus === refundStatus ? 0 : 1),
      };
      orders.set(intent, next);
      return {
        outcome: "applied",
        kind,
        orderId: "ord_1",
        amountRefunded,
        refundStatus,
        paymentStatus,
      } satisfies RecordedOrderRefund;
    },
    async recordError(message, context) {
      errors.push({ message, context });
    },
  };

  return {
    io,
    orders,
    errors,
    known,
    setCharge(next: Partial<ChargeRefundView>) {
      const current = charges.get(CHARGE)!;
      charges.set(CHARGE, { ...current, ...next });
    },
    failRetrieve() {
      retrieveFails = true;
    },
  };
}

function memoryGate(): StripeEventGate & { rows: Map<string, { status: string }> } {
  const rows = new Map<string, { status: string; lease: string | null }>();
  return {
    rows,
    async claim(eventId) {
      const row = rows.get(eventId);
      if (row?.status === "processed") return { outcome: "duplicate", lease: null };
      const lease = "lease-" + eventId;
      rows.set(eventId, { status: "processing", lease });
      return { outcome: "claimed", lease };
    },
    async complete(eventId) {
      const row = rows.get(eventId);
      if (!row) return false;
      row.status = "processed";
      return true;
    },
    async release(eventId) {
      const row = rows.get(eventId);
      if (row) row.status = "failed";
    },
  };
}

describe("charge refund state", () => {
  it("maps none, partial, and full from cumulative cents", () => {
    expect(refundStatusFor(0, 1800)).toBe("none");
    expect(refundStatusFor(500, 1800)).toBe("partial");
    expect(refundStatusFor(1800, 1800)).toBe("full");
  });

  it("moves a paid laundry order to refunded and back when the refund fails", () => {
    expect(laundryStatusAfterRefund("paid", "partial")).toBe("partially_refunded");
    expect(laundryStatusAfterRefund("partially_refunded", "full")).toBe("refunded");
    expect(laundryStatusAfterRefund("refunded", "none")).toBe("paid");
    expect(laundryStatusAfterRefund("unpaid", "full")).toBeNull();
    expect(paidStatusAfterRefund("paid", "partial")).toBe("partially_refunded");
    expect(paidStatusAfterRefund("partially_refunded", "full")).toBe("refunded");
    expect(paidStatusAfterRefund("refunded", "none")).toBe("paid");
    expect(paidStatusAfterRefund("unpaid", "full")).toBeNull();
  });
});

describe("stripe-webhook refunds with mocked Stripe", () => {
  it("full refund", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 1800, amountRefunded: 1800 });
    const result = await applyOrderRefundEvent("charge.refunded", { id: CHARGE, payment_intent: INTENT }, mem.io, "evt_full");
    expect(result).toEqual({ ok: true, outcome: "settled" });
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 1800, refundStatus: "full", paymentStatus: "refunded" });
    expect(mem.errors).toEqual([]);
  });

  it("two partial refunds", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 1800, amountRefunded: 500 });
    const first = await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_p1");
    expect(first.ok).toBe(true);
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 500, refundStatus: "partial", paymentStatus: "partially_refunded" });
    mem.setCharge({ amountRefunded: 1200 });
    const second = await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_p2");
    expect(second.ok).toBe(true);
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 1200, refundStatus: "partial", paymentStatus: "partially_refunded" });
  });

  it("duplicate event replay counting once", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 1800, amountRefunded: 1800 });
    const gate = memoryGate();
    const handle = async (): Promise<HandlerResult> => {
      const applied = await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_dup");
      return applied.ok ? { ok: true, outcome: applied.outcome } : { ok: false, retry: true };
    };
    const first = await deliverStripeEvent("evt_dup", "charge.refunded", gate, handle);
    const second = await deliverStripeEvent("evt_dup", "charge.refunded", gate, handle);
    expect(first).toEqual({ httpStatus: 200, applied: true, duplicate: false });
    expect(second).toEqual({ httpStatus: 200, applied: false, duplicate: true });
    expect(mem.orders.get(INTENT)?.writes).toBe(1);
    expect(mem.orders.get(INTENT)?.amountRefunded).toBe(1800);
  });

  it("out-of-order delivery", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 1800, amountRefunded: 1200 });
    const later = await applyOrderRefundEvent(
      "charge.refunded",
      { id: CHARGE, amount_refunded: 1200 },
      mem.io,
      "evt_later",
    );
    expect(later.ok).toBe(true);
    mem.setCharge({ amountRefunded: 1200 });
    const earlier = await applyOrderRefundEvent(
      "charge.refunded",
      { id: CHARGE, amount_refunded: 500 },
      mem.io,
      "evt_earlier",
    );
    expect(earlier.ok).toBe(true);
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 1200, refundStatus: "partial" });
  });

  it("unknown PaymentIntent", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: "pi_missing", amount: 1800, amountRefunded: 1800 });
    const result = await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_unknown");
    expect(result).toEqual({ ok: true, outcome: "ignored" });
    expect(mem.orders.size).toBe(0);
    expect(mem.errors).toEqual([
      expect.objectContaining({ message: "refund for an unknown PaymentIntent" }),
    ]);
  });

  it("over-refund", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 1800, amountRefunded: 1900 });
    const result = await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_over");
    expect(result).toEqual({ ok: true, outcome: "ignored" });
    expect(mem.orders.size).toBe(0);
    expect(mem.errors).toEqual([
      expect.objectContaining({ message: "refund greater than the charge" }),
    ]);
  });

  it("cart full refund", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 1500, amountRefunded: 1500 }, "cart");
    const result = await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_cart_full");
    expect(result).toEqual({ ok: true, outcome: "settled" });
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 1500, refundStatus: "full", paymentStatus: "refunded" });
  });

  it("cart two partial refunds", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 1500, amountRefunded: 400 }, "cart");
    await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_cart_p1");
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 400, refundStatus: "partial", paymentStatus: "partially_refunded" });
    mem.setCharge({ amountRefunded: 900 });
    await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_cart_p2");
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 900, refundStatus: "partial", paymentStatus: "partially_refunded" });
  });

  it("store full refund", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 4100, amountRefunded: 4100 }, "shop");
    const result = await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_shop_full");
    expect(result).toEqual({ ok: true, outcome: "settled" });
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 4100, refundStatus: "full", paymentStatus: "refunded" });
  });

  it("store partial refund", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 4100, amountRefunded: 700 }, "shop");
    const result = await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_shop_partial");
    expect(result).toEqual({ ok: true, outcome: "settled" });
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 700, refundStatus: "partial", paymentStatus: "partially_refunded" });
  });

  it("refund.updated after a failed refund restores the paid totals", async () => {
    const mem = memoryIo({ id: CHARGE, paymentIntentId: INTENT, amount: 1800, amountRefunded: 1800 });
    await applyOrderRefundEvent("charge.refunded", { id: CHARGE }, mem.io, "evt_full");
    mem.setCharge({ amountRefunded: 0 });
    const failed = await applyOrderRefundEvent(
      "refund.updated",
      { id: "re_failed", payment_intent: INTENT, status: "failed" },
      mem.io,
      "evt_failed",
    );
    expect(failed).toEqual({ ok: true, outcome: "settled" });
    expect(mem.orders.get(INTENT)).toMatchObject({ amountRefunded: 0, refundStatus: "none", paymentStatus: "paid" });
  });
});
