import { describe, expect, it, vi } from "vitest";
import { bagCountRefundCents, refundChoices, settleBagCount, type CountRefundDeps, type RefundToSend, type StripeAnswer } from "./bagCountRefund.ts";

const one: RefundToSend = { refund_id: "r1", intent: "pi_1", cents: 500, attempt: 1 };
const two: RefundToSend = { refund_id: "r2", intent: "pi_2", cents: 100, attempt: 2 };
const make = (answers: StripeAnswer[], refunds = [one]) => {
  const finish = vi.fn(async () => undefined);
  const refund = vi.fn(async (_r: RefundToSend, _key: string) => answers.shift()!);
  const decide = vi.fn(async (_c: string, _bags: number | null, _cents: number | null) => ({ ok: true as const, refunds }));
  const find = vi.fn(async (_r: RefundToSend): Promise<StripeAnswer | null> => null);
  const deps: CountRefundDeps = { find, read: async () => ({ counted_bags: 3, promo_code: null }), decide, refund, finish };
  return { deps, finish, refund, decide, find };
};

describe("what a wrong count costs", () => {
  it("is the difference on the same price ladder, not a per-bag share", () => {
    expect(bagCountRefundCents(3, 2, null)).toBe(1800 - 1300);
    expect(bagCountRefundCents(2, 1, null)).toBe(1300 - 700);
    expect(bagCountRefundCents(5, 4, null)).toBe(2500 - 2200);
    expect(bagCountRefundCents(40, 1, null)).toBe(20000 - 700);
  });
  it("takes the promo off both prices", () => {
    expect(bagCountRefundCents(3, 2, "WELCOME15")).toBe(1530 - 1105);
  });
  it("lists every lower count", () => {
    expect(refundChoices({ counted_bags: 3, promo_code: null })).toEqual([{ bags: 1, cents: 1100 }, { bags: 2, cents: 500 }]);
    expect(refundChoices({ counted_bags: 1, promo_code: null })).toEqual([]);
  });
  it("is nothing for a count that isn't lower, or isn't a count", () => {
    for (const right of [3, 4, 0, -1, 1.5, Number.NaN]) expect(bagCountRefundCents(3, right, null)).toBe(0);
  });
});

describe("settling one", () => {
  it("keeps the count without asking Stripe", async () => {
    const t = make([]);
    expect(await settleBagCount("c", null, t.deps)).toEqual({ status: "kept" });
    expect(t.decide).toHaveBeenCalledWith("c", null, null);
    expect(t.refund).not.toHaveBeenCalled();
  });
  it("sends the difference with a key that belongs to this try", async () => {
    const t = make([{ ok: true, id: "re_1", status: "pending" }]);
    expect(await settleBagCount("c", 2, t.deps)).toEqual({ status: "refunded", cents: 500 });
    expect(t.decide).toHaveBeenCalledWith("c", 2, 500);
    expect(t.refund).toHaveBeenCalledWith(one, "order-refund:r1:1");
    expect(t.finish).toHaveBeenCalledWith(one, "pending", "re_1", null);
  });
  it("records a clear no, and still sends the others", async () => {
    const t = make([{ ok: false, refused: true, message: "Already refunded" }, { ok: true, id: "re_2", status: "succeeded" }], [one, two]);
    expect(await settleBagCount("c", 2, t.deps)).toEqual({ status: "failed", message: "Already refunded" });
    expect(t.finish.mock.calls).toEqual([[one, "failed", null, "Already refunded"], [two, "succeeded", "re_2", null]]);
  });
  it("says it doesn't know when Stripe didn't answer, and records nothing", async () => {
    const t = make([{ ok: false, refused: false }]);
    expect(await settleBagCount("c", 2, t.deps)).toEqual({ status: "unknown" });
    expect(t.finish).not.toHaveBeenCalled();
  });
  it("uses the one an earlier try already sent, however long ago", async () => {
    const t = make([]);
    t.find.mockResolvedValue({ ok: true, id: "re_old", status: "succeeded" });
    expect(await settleBagCount("c", 2, t.deps)).toEqual({ status: "refunded", cents: 500 });
    expect(t.refund).not.toHaveBeenCalled();
    expect(t.finish).toHaveBeenCalledWith(one, "succeeded", "re_old", null);
  });
  it("sends nothing when it can't look for an earlier one", async () => {
    const t = make([]);
    t.find.mockResolvedValue({ ok: false, refused: false });
    expect(await settleBagCount("c", 2, t.deps)).toEqual({ status: "unknown" });
    expect(t.refund).not.toHaveBeenCalled();
  });
  it("asks for nothing when there's nothing left to send", async () => {
    const t = make([], []);
    expect(await settleBagCount("c", 2, t.deps)).toEqual({ status: "refunded", cents: 500 });
    expect(t.refund).not.toHaveBeenCalled();
  });
  it("passes on the database's reason", async () => {
    const t = make([]);
    t.deps.decide = async () => ({ ok: false, message: "This one is already answered" });
    expect(await settleBagCount("c", 2, t.deps)).toEqual({ status: "refused", message: "This one is already answered" });
  });
});
