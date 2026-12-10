import { supabase } from "../src/lib/supabase";
import { chargeCart, resetCheckoutBackoffForTests, setCheckoutBackoffForTests } from "../src/lib/cartCharge";
import { presentCartPayment as presentCartPaymentWeb } from "../src/lib/payments.web";
import {
  cartFingerprint,
  checkoutAttemptIdForCart,
  claimPayTap,
  finishCheckoutAttempt,
  releasePayTap,
  resetCheckoutAttemptForTests,
} from "../src/lib/checkoutAttempt";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MILK = { productId: "wm1", retailerId: "walmart", name: "Whole Milk, 1 gal", qty: 2, unitPriceCents: 348 };
const EGGS = { productId: "wm2", retailerId: "walmart", name: "Eggs, dozen", qty: 1, unitPriceCents: 294 };

const invoke = supabase.functions.invoke as jest.Mock;

function attemptId(call: number): string {
  const options = invoke.mock.calls[call] as [string, { body: { checkoutAttemptId: string }; headers: { "Idempotency-Key": string } }] | undefined;
  if (!options) throw new Error("missing invoke");
  return options[1].body.checkoutAttemptId;
}

beforeEach(() => {
  resetCheckoutAttemptForTests();
  resetCheckoutBackoffForTests();
  invoke.mockReset();
});

describe("checkout attempt id", () => {
  it("mints one UUID v4 and reuses it for the same cart", () => {
    const first = checkoutAttemptIdForCart([MILK, EGGS]);
    const again = checkoutAttemptIdForCart([EGGS, MILK]);
    expect(first).toMatch(UUID_V4);
    expect(again).toBe(first);
    expect(first).not.toContain("secret");
  });

  it("mints a new id when the quantity changes", () => {
    const first = checkoutAttemptIdForCart([MILK]);
    const next = checkoutAttemptIdForCart([{ ...MILK, qty: 3 }]);
    expect(next).toMatch(UUID_V4);
    expect(next).not.toBe(first);
    expect(cartFingerprint([MILK])).toBe("wm1:2:348");
  });

  it("mints a new id after the attempt is paid, canceled, or failed", () => {
    const first = checkoutAttemptIdForCart([MILK]);
    finishCheckoutAttempt();
    expect(checkoutAttemptIdForCart([MILK])).not.toBe(first);
  });

  it("sends the same id in the body and the Idempotency-Key header", async () => {
    invoke.mockResolvedValue({ data: { ok: false, code: "checkout_restart" }, error: { name: "FunctionsHttpError", context: { status: 500 } } });
    const result = await chargeCart([MILK]);
    expect(result.ok).toBe(false);
    expect(invoke).toHaveBeenCalledWith("stripe-charge-cart", expect.objectContaining({
      headers: { "Idempotency-Key": attemptId(0) },
    }));
    expect(attemptId(0)).toMatch(UUID_V4);
  });

  it("reuses the id after a network failure and after checkout_restart", async () => {
    invoke
      .mockResolvedValueOnce({ data: null, error: { name: "FunctionsFetchError", message: "Network request failed" } })
      .mockResolvedValueOnce({ data: { ok: false, code: "checkout_restart", paymentCancelled: true }, error: { name: "FunctionsHttpError", context: { status: 500 } } });
    const network = await chargeCart([MILK]);
    const restart = await chargeCart([MILK]);
    expect(network.ok).toBe(false);
    expect(network.message).toMatch(/Nothing was charged/);
    expect(restart.ok).toBe(false);
    expect(restart.message).toMatch(/reset before it could finish/);
    expect(attemptId(0)).toBe(attemptId(1));
  });

  it("409 checkout_conflict rotates the id and the next charge is the single retry", async () => {
    invoke
      .mockResolvedValueOnce({ data: { ok: false, code: "checkout_conflict" }, error: { name: "FunctionsHttpError", context: { status: 409 } } })
      .mockResolvedValueOnce({ data: null, error: { name: "FunctionsFetchError", message: "Network request failed" } });
    const conflict = await chargeCart([MILK]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(conflict.ok).toBe(false);
    expect(conflict.message).toMatch(/different cart/);
    await chargeCart([MILK]);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(attemptId(1)).not.toBe(attemptId(0));
  });

  it("409 already_paid is success once and does not charge again", async () => {
    invoke.mockResolvedValue({
      data: { ok: false, code: "already_paid", retailOrderId: "ord_1" },
      error: { name: "FunctionsHttpError", context: { status: 409 } },
    });
    const paid = await chargeCart([MILK]);
    expect(paid.ok).toBe(true);
    if (paid.ok) expect(paid.kind).toBe("already_paid");
    expect(invoke).toHaveBeenCalledTimes(1);
    await chargeCart([MILK]);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(attemptId(1)).not.toBe(attemptId(0));
  });

  it("503 backs off, retries once with the same id, then says to try again", async () => {
    setCheckoutBackoffForTests(0);
    const unavailable = { data: null, error: { name: "FunctionsHttpError", context: { status: 503 } } };
    invoke.mockResolvedValueOnce(unavailable).mockResolvedValueOnce(unavailable);
    const result = await chargeCart([MILK]);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(attemptId(0)).toBe(attemptId(1));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Try again/);
    expect(checkoutAttemptIdForCart([MILK])).toBe(attemptId(0));
  });

  it("503 does not send the retry before the backoff", async () => {
    jest.useFakeTimers();
    setCheckoutBackoffForTests(200);
    invoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", context: { status: 503 } } });
    const pending = chargeCart([MILK]);
    await jest.advanceTimersByTimeAsync(0);
    expect(invoke).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(199);
    expect(invoke).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(attemptId(0)).toBe(attemptId(1));
    expect(result.message).toMatch(/Try again/);
    jest.useRealTimers();
  });

  it("400 route_invalid explains the window and does not retry", async () => {
    invoke.mockResolvedValue({
      data: { ok: false, code: "route_invalid" },
      error: { name: "FunctionsHttpError", context: { status: 400 } },
    });
    const result = await chargeCart([MILK]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("route_invalid");
    expect(result.message).toMatch(/route or window/);
    expect(result.message).toMatch(/Pick another time/);
    await chargeCart([MILK]);
    expect(attemptId(1)).not.toBe(attemptId(0));
  });

  it("always sends a checkoutAttemptId, including after a missing-id 400", async () => {
    invoke.mockResolvedValueOnce({
      data: { ok: false, code: "idempotency_key_required" },
      error: { name: "FunctionsHttpError", context: { status: 400 } },
    });
    await chargeCart([MILK]);
    const id = attemptId(0);
    expect(id).toMatch(UUID_V4);
    const sent = invoke.mock.calls[0]?.[1] as { body: { checkoutAttemptId: string }; headers: { "Idempotency-Key": string } };
    expect(sent.headers["Idempotency-Key"]).toBe(id);
    expect(sent.body.checkoutAttemptId).toBe(id);
    await chargeCart([MILK]);
    expect(attemptId(1)).toBe(id);
  });

  it("does not award a web success when the charge fails or only returns a client secret", async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { name: "FunctionsFetchError", message: "Network request failed" } });
    const failed = await presentCartPaymentWeb([MILK]);
    expect(failed.ok).toBe(false);
    expect(failed.message.toLowerCase()).not.toContain("simulated");

    invoke.mockResolvedValueOnce({
      data: { ok: true, retailOrderId: "ord_1", clientSecret: "pi_1_secret_x", amountCents: 696 },
      error: null,
    });
    const unconfirmed = await presentCartPaymentWeb([MILK]);
    expect(unconfirmed.ok).toBe(false);
    expect(unconfirmed.message).toMatch(/have not been charged/);
    expect(attemptId(0)).toBe(attemptId(1));
  });
});

describe("Pay tap guard", () => {
  it("rejects a second claim until the first tap is released", () => {
    const held = { current: false };
    expect(claimPayTap(held)).toBe(true);
    expect(claimPayTap(held)).toBe(false);
    expect(claimPayTap(held)).toBe(false);
    releasePayTap(held);
    expect(claimPayTap(held)).toBe(true);
  });
});
