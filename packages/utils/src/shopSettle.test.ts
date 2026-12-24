import { describe, expect, it, vi } from "vitest";
import { settleShopOrders, settleShopStep, type ShopIntent, type ShopLedger, type ShopStep, type ShopStripe } from "./shopSettle.ts";

const step = (over: Partial<ShopStep> = {}): ShopStep => ({ action: "capture", id: "p1", order_id: "o1", intent_id: "pi_1", cents: 4100, attempt: 1, ...over });
const intent = (status: string, amountReceived = 0): ShopIntent => ({ id: "pi_1", status, amountReceived });
function world(first: ShopIntent) {
  const stripe = {
    retrieve: vi.fn(async () => first),
    capture: vi.fn(async (_id: string, cents: number) => intent("succeeded", cents)),
    cancel: vi.fn(async () => intent("canceled")),
    findRefund: vi.fn(async (): Promise<{ id: string; status: string | null } | null> => null),
    refund: vi.fn(async (): Promise<Awaited<ReturnType<ShopStripe["refund"]>>> => ({ ok: true, id: "re_1", status: "succeeded" })),
  } satisfies ShopStripe;
  const ledger = { captured: vi.fn(async () => undefined), released: vi.fn(async () => undefined), refunded: vi.fn(async () => undefined) } satisfies ShopLedger;
  return { stripe, ledger };
}

describe("charging for what's coming", () => {
  it("takes the new total, not the hold", async () => {
    const { stripe, ledger } = world(intent("requires_capture"));
    expect(await settleShopStep(step(), stripe, ledger)).toBe("done");
    expect(stripe.capture).toHaveBeenCalledWith("pi_1", 4100, "shop-capture:o1");
    expect(ledger.captured).toHaveBeenCalledWith("pi_1", 4100);
  });
  it("only writes it down when an earlier try already took it", async () => {
    const { stripe, ledger } = world(intent("succeeded", 4100));
    await settleShopStep(step(), stripe, ledger);
    expect(stripe.capture).not.toHaveBeenCalled();
    expect(ledger.captured).toHaveBeenCalledWith("pi_1", 4100);
  });
  it("says so when the hold is gone", async () => {
    const { stripe, ledger } = world(intent("canceled"));
    await settleShopStep(step(), stripe, ledger);
    expect(ledger.released).toHaveBeenCalledWith("p1", "the hold ran out");
    expect(ledger.captured).not.toHaveBeenCalled();
  });
  it("waits when Stripe isn't finished", async () => {
    const { stripe, ledger } = world(intent("processing"));
    expect(await settleShopStep(step(), stripe, ledger)).toBe("later");
    expect(ledger.captured).not.toHaveBeenCalled();
    expect(ledger.released).not.toHaveBeenCalled();
  });
});

it.each(["requires_capture", "requires_payment_method", "requires_action"])("gives back a hold that's %s", async (status) => {
  const { stripe, ledger } = world(intent(status));
  await settleShopStep(step({ action: "cancel", cents: 0 }), stripe, ledger);
  expect(stripe.capture).not.toHaveBeenCalled();
  expect(ledger.released).toHaveBeenCalledWith("p1", "the order ended");
});

describe("refunds", () => {
  const refund = step({ action: "refund", id: "r1", cents: 500 });
  it("sends one", async () => {
    const { stripe, ledger } = world(intent("succeeded"));
    await settleShopStep(refund, stripe, ledger);
    expect(stripe.refund).toHaveBeenCalledWith(refund, "shop-refund:r1:1");
    expect(ledger.refunded).toHaveBeenCalledWith("r1", 1, "succeeded", "re_1", null);
  });
  it("never sends a second when an earlier try got through", async () => {
    const { stripe, ledger } = world(intent("succeeded"));
    stripe.findRefund.mockResolvedValue({ id: "re_0", status: "pending" });
    await settleShopStep(refund, stripe, ledger);
    expect(stripe.refund).not.toHaveBeenCalled();
    expect(ledger.refunded).toHaveBeenCalledWith("r1", 1, "pending", "re_0", null);
  });
  it("knows a no from no answer", async () => {
    const { stripe, ledger } = world(intent("succeeded"));
    stripe.refund.mockResolvedValueOnce({ ok: false, refused: false, message: "timeout" }).mockResolvedValueOnce({ ok: false, refused: true, message: "charge disputed" });
    expect(await settleShopStep(refund, stripe, ledger)).toBe("later");
    expect(ledger.refunded).not.toHaveBeenCalled();
    await settleShopStep(refund, stripe, ledger);
    expect(ledger.refunded).toHaveBeenCalledWith("r1", 1, "failed", null, "charge disputed");
  });
});

it("one bad order doesn't stop the others", async () => {
  const { stripe, ledger } = world(intent("requires_capture"));
  stripe.retrieve.mockRejectedValueOnce(new Error("network"));
  expect(await settleShopOrders([step(), step({ order_id: "o2" })], stripe, ledger)).toEqual({ done: 1, later: 0, failed: ["network"] });
});
