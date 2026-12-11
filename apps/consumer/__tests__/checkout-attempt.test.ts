import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "../src/lib/supabase";
import { chargeCart, resetCheckoutBackoffForTests, resetCheckoutTimeoutForTests, setCheckoutBackoffForTests, setCheckoutTimeoutForTests } from "../src/lib/cartCharge";
import { signOut } from "../src/lib/auth";
import { presentCartPayment as presentCartPaymentWeb } from "../src/lib/payments.web";
import { useCart } from "../src/store/cart";
import { useSession } from "../src/store/session";
import {
  cartFingerprint,
  checkoutAttemptIdForCart,
  checkoutStorageKey,
  claimPayTap,
  commitPaidCheckout,
  finishCheckoutAttempt,
  flushCheckoutAttemptPersistence,
  forgetCheckoutAttemptMemory,
  releasePayTap,
  resetCheckoutAttemptForTests,
  restoreCheckoutAttempt,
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
  useSession.setState({ session: null, user: null, initializing: false });
  resetCheckoutAttemptForTests();
  resetCheckoutBackoffForTests();
  resetCheckoutTimeoutForTests();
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

  it("does not call stripe-charge-cart from web", async () => {
    const result = await presentCartPaymentWeb([MILK]);
    expect(invoke).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Rapidual app/);
    expect(result.message.toLowerCase()).not.toContain("simulated");
  });
});

describe("checkout attempt persistence and timeout", () => {
  it("restores the same id after the in-memory copy is dropped", async () => {
    const first = checkoutAttemptIdForCart([MILK]);
    await flushCheckoutAttemptPersistence();
    forgetCheckoutAttemptMemory();
    await restoreCheckoutAttempt();
    expect(checkoutAttemptIdForCart([MILK])).toBe(first);
  });

  it("aborts a hung charge after the client timeout and keeps the id", async () => {
    jest.useFakeTimers();
    setCheckoutTimeoutForTests(30);
    invoke.mockImplementation(() => new Promise(() => undefined));
    const pending = chargeCart([MILK]);
    await jest.advanceTimersByTimeAsync(29);
    expect(invoke).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/reach payments/);
    expect(checkoutAttemptIdForCart([MILK])).toBe(attemptId(0));
    jest.useRealTimers();
  });
});

describe("checkout attempt account and paid-cart order", () => {
  it("scopes the stored id to the signed-in user and clears it on sign-out", async () => {
    useSession.setState({ user: { id: "user-a" } as never, session: { user: { id: "user-a" } } as never, initializing: false });
    resetCheckoutAttemptForTests();
    const idA = checkoutAttemptIdForCart([MILK]);
    await flushCheckoutAttemptPersistence();
    expect(checkoutStorageKey()).toBe("rapidual.checkoutAttempt:user-a");
    expect(JSON.parse((await AsyncStorage.getItem("rapidual.checkoutAttempt:user-a")) as string).id).toBe(idA);
    expect(await AsyncStorage.getItem("rapidual.checkoutAttempt")).toBeNull();
    useCart.setState({ items: { wm1: 2 } });
    await signOut();
    expect(await AsyncStorage.getItem("rapidual.checkoutAttempt:user-a")).toBeNull();
    expect(useCart.getState().items).toEqual({});
    useSession.setState({ user: { id: "user-b" } as never, session: { user: { id: "user-b" } } as never, initializing: false });
    expect(checkoutAttemptIdForCart([MILK])).not.toBe(idA);
    expect(checkoutStorageKey()).toBe("rapidual.checkoutAttempt:user-b");
  });

  it("persists the empty cart before it removes the attempt id", async () => {
    useCart.setState({ items: { wm1: 2 } });
    checkoutAttemptIdForCart([MILK]);
    await flushCheckoutAttemptPersistence();
    const events: string[] = [];
    const internal = (AsyncStorage as unknown as { __INTERNAL_MOCK_STORAGE__: Record<string, string> }).__INTERNAL_MOCK_STORAGE__;
    jest.spyOn(AsyncStorage, "setItem").mockImplementation(async (key, value) => {
      events.push(`set:${String(key)}`);
      internal[String(key)] = String(value);
    });
    jest.spyOn(AsyncStorage, "removeItem").mockImplementation(async (key) => {
      if (String(key).startsWith("rapidual.checkoutAttempt")) {
        expect(internal["rapidual-cart"] ?? "").toContain('"items":{}');
      }
      events.push(`del:${String(key)}`);
      delete internal[String(key)];
    });
    await commitPaidCheckout();
    const cartWrite = events.findIndex((event) => event === "set:rapidual-cart");
    const idDelete = events.findIndex((event) => event.startsWith("del:rapidual.checkoutAttempt"));
    expect(cartWrite).toBeGreaterThanOrEqual(0);
    expect(idDelete).toBeGreaterThan(cartWrite);
    jest.restoreAllMocks();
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
