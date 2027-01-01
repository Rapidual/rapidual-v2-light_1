import { describe, expect, it, vi } from "vitest";
import { factsOf, letGo, lookAt, type WatchDeps } from "./stripeWatch.ts";

const intent = (over = {}) => ({ id: "pi_1", status: "requires_capture", amount: 2799, amount_received: 0, livemode: false, latest_charge: { amount_refunded: 0, balance_transaction: null, payment_method_details: { card: { capture_before: 1798761600 } } }, ...over });
const paid = (over = {}) => intent({ status: "succeeded", amount_received: 2700, latest_charge: { amount_refunded: 300, balance_transaction: { fee: 108 }, payment_method_details: { card: {} } }, ...over });

describe("what we copy from Stripe", () => {
  it("keeps the day a hold ends, and no fee until money moves", () => {
    expect(factsOf(intent())).toEqual({ intent_id: "pi_1", status: "requires_capture", amount_cents: 2799, received_cents: 0, refunded_cents: 0, fee_cents: null, live: false, capture_before: "2027-01-01T00:00:00.000Z" });
    expect(factsOf(paid())).toMatchObject({ received_cents: 2700, refunded_cents: 300, fee_cents: 108, capture_before: null });
    // Not expanded, so it's an id and not a number.
    expect(factsOf(paid({ latest_charge: { amount_refunded: 0, balance_transaction: "txn_1" } }))?.fee_cents).toBeNull();
  });
  it("writes nothing down from an answer it doesn't understand", () => {
    for (const bad of [null, "pi_1", {}, intent({ id: "ch_1" }), intent({ amount: "2799" }), intent({ amount: 27.99 }), intent({ livemode: undefined }), intent({ status: 4 })]) expect(factsOf(bad)).toBeNull();
  });
  it("carries on past one that fails", async () => {
    const save = vi.fn(async () => undefined), retrieve = vi.fn(async (id: string) => { if (id === "pi_2") throw new Error("down"); return intent({ id }); });
    expect(await lookAt(["pi_1", "pi_2", "pi_3"], { retrieve, save }, 2)).toEqual({ checked: 2, failed: 1 });
    expect(save).toHaveBeenCalledTimes(2);
    expect(await lookAt(["pi_1"], { retrieve, save: async () => { throw new Error("db"); } })).toEqual({ checked: 0, failed: 1 });
  });
});

describe("letting a hold go", () => {
  const deps = (over: Partial<WatchDeps> = {}): WatchDeps => ({ retrieve: vi.fn(async () => intent()), cancel: vi.fn(async () => intent({ status: "canceled" })), save: vi.fn(async () => undefined), mayRelease: vi.fn(async () => ({ row_id: "r1", what: "store" as const, state: "held" })), released: vi.fn(async () => undefined), ...over });
  it("never touches one on a live order", async () => {
    const d = deps({ mayRelease: async () => null });
    expect(await letGo("pi_1", d)).toEqual({ ok: false, code: "not_allowed" });
    expect(d.retrieve).not.toHaveBeenCalled();
    expect(d.cancel).not.toHaveBeenCalled();
  });
  it("cancels it with one key, and writes it down both places", async () => {
    const d = deps();
    expect(await letGo("pi_1", d)).toEqual({ ok: true });
    expect(d.cancel).toHaveBeenCalledWith("pi_1", "watch-release:pi_1");
    expect(d.save).toHaveBeenCalledWith([expect.objectContaining({ status: "canceled" })]);
    expect(d.released).toHaveBeenCalledWith({ row_id: "r1", what: "store", state: "held" });
  });
  it("never gives back money that moved", async () => {
    const d = deps({ retrieve: async () => paid() });
    expect(await letGo("pi_1", d)).toEqual({ ok: false, code: "charged" });
    expect(d.cancel).not.toHaveBeenCalled();
    expect(d.released).not.toHaveBeenCalled();
  });
  it("believes Stripe when it was captured while we asked", async () => {
    const retrieve = vi.fn().mockResolvedValueOnce(intent()).mockResolvedValueOnce(paid()), d = deps({ retrieve, cancel: async () => { throw new Error("already captured"); } });
    expect(await letGo("pi_1", d)).toEqual({ ok: false, code: "charged" });
    expect(d.released).not.toHaveBeenCalled();
  });
  it("finishes one that's already canceled, without canceling again", async () => {
    const d = deps({ retrieve: async () => intent({ status: "canceled" }) });
    expect(await letGo("pi_1", d)).toEqual({ ok: true });
    expect(d.cancel).not.toHaveBeenCalled();
    const known = deps({ retrieve: async () => intent({ status: "canceled" }), mayRelease: async () => ({ row_id: "r1", what: "pickup" as const, state: "released" }) });
    await letGo("pi_1", known);
    expect(known.released).not.toHaveBeenCalled();
  });
});
