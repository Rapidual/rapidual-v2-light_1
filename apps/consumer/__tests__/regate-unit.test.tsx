/**
 * QA re-gate of PR #39 at 5bfee18. Drop into apps/consumer/__tests__/.
 * Product-path tests: they never call flushCheckoutAttemptPersistence / restoreCheckoutAttempt by hand
 * (the SE's P39-1 test does, which hides a missing write or a missing restore in chargeCart).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ThemeProvider } from "@rapidual/ui";
import { configure, fireEvent, render, waitFor } from "@testing-library/react-native";
import Cart from "../app/cart";
import { stockCatalog } from "../test-support/catalog";
import { useCart } from "../src/store/cart";
import { chargeCart, setCheckoutBackoffForTests, setCheckoutTimeoutForTests, resetCheckoutTimeoutForTests } from "../src/lib/cartCharge";
import { forgetCheckoutAttemptMemory, resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";
import { presentCartPayment } from "../src/lib/payments";
configure({ asyncUtilTimeout: 3000 });

const KEY = "rapidual.checkoutAttempt";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => mockInvoke(...args) },
    from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }),
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  },
}));
const mockBack = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ back: mockBack, push: jest.fn() }) }));
jest.mock("expo-constants", () => ({ __esModule: true, default: { executionEnvironment: "bare" }, ExecutionEnvironment: { StoreClient: "storeClient" } }));
const mockSheet = { init: jest.fn(), present: jest.fn() };
jest.mock("@stripe/stripe-react-native", () => ({
  initPaymentSheet: (...a: unknown[]) => mockSheet.init(...a),
  presentPaymentSheet: (...a: unknown[]) => mockSheet.present(...a),
}), { virtual: true });
jest.mock("../src/store/activity", () => ({ useActivity: { getState: () => ({ hydrate: jest.fn() }) } }));

const MILK = { productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 };
const ok = (n: number) => ({ data: { ok: true, retailOrderId: "ord_" + n, clientSecret: "pi_" + n + "_secret_x", amountCents: 696 }, error: null });
const http = (status: number, body: Record<string, unknown> | null) => ({ data: body, error: { name: "FunctionsHttpError", message: "x", context: { status } } });
const netFail = { data: null, error: { name: "FunctionsFetchError", message: "Network request failed" } };
const ids = () => mockInvoke.mock.calls.map((c) => (c[1] as { body: { checkoutAttemptId: string } }).body.checkoutAttemptId);
const drain = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
const stored = async () => { const raw = await AsyncStorage.getItem(KEY); return raw === null ? null : JSON.parse(raw); };
const renderCart = async () => await render(<ThemeProvider scheme="light"><Cart /></ThemeProvider>);
const tap = async (u: Awaited<ReturnType<typeof renderCart>>) => { await fireEvent.press(u.getByTestId("cart-pay")); };
const idle = (u: Awaited<ReturnType<typeof renderCart>>) => waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());

beforeEach(async () => {
  stockCatalog();
  resetCheckoutAttemptForTests(); setCheckoutBackoffForTests(5); resetCheckoutTimeoutForTests();
  await AsyncStorage.clear(); await drain();
  mockInvoke.mockReset(); mockBack.mockReset();
  mockSheet.init.mockReset().mockResolvedValue({}); mockSheet.present.mockReset().mockResolvedValue({});
  useCart.setState({ items: { wm1: 2 } });
});

describe("P39-1 restore: the product path (chargeCart), no manual flush or restore", () => {
  it("R1 network failure, process killed (memory dropped, storage kept), Pay again: SAME id", async () => {
    mockInvoke.mockResolvedValueOnce(netFail).mockResolvedValueOnce(ok(1));
    await chargeCart([MILK]);
    forgetCheckoutAttemptMemory();                       // kill: the in-memory id is gone, AsyncStorage is the disk
    await chargeCart([MILK]);
    expect(ids()[0]).toMatch(UUID_V4); expect(ids()[1]).toBe(ids()[0]);
  });
  it("R2 the stored record is exactly {id, fingerprint}: no client secret, no user data", async () => {
    mockInvoke.mockResolvedValueOnce(ok(1));
    await chargeCart([MILK]); await drain();
    const rec = await stored();
    expect(Object.keys(rec).sort()).toEqual(["fingerprint", "id"]);
    expect(JSON.stringify(rec)).not.toMatch(/secret|pi_|@/);
  });
  it("R3 cart edited after the kill: fingerprint mismatch mints a NEW id and replaces the stored one", async () => {
    mockInvoke.mockResolvedValueOnce(netFail).mockResolvedValueOnce(ok(2));
    await chargeCart([MILK]); forgetCheckoutAttemptMemory();
    await chargeCart([{ ...MILK, qty: 3 }]); await drain();
    expect(ids()[1]).not.toBe(ids()[0]);
    expect((await stored()).id).toBe(ids()[1]);
  });
  it("R4 corrupt or malformed stored row never blocks Pay", async () => {
    for (const bad of ["{not json", "123", JSON.stringify({ id: 5 }), JSON.stringify({ id: "", fingerprint: "" }), "null"]) {
      await AsyncStorage.setItem(KEY, bad); forgetCheckoutAttemptMemory(); mockInvoke.mockReset().mockResolvedValueOnce(netFail);
      const res = await chargeCart([MILK]);
      expect(res.ok).toBe(false); expect(ids()[0]).toMatch(UUID_V4);
      resetCheckoutAttemptForTests(); await drain();
    }
  });
  it("R5 id retired after SUCCESS: storage cleared, and after a kill the next checkout is a NEW id", async () => {
    mockInvoke.mockResolvedValueOnce(ok(1)).mockResolvedValueOnce(ok(2));
    const res = await presentCartPayment([MILK]); expect(res.ok).toBe(true); await drain();
    expect(await stored()).toBeNull();
    forgetCheckoutAttemptMemory(); await chargeCart([MILK]);
    expect(ids()[1]).not.toBe(ids()[0]);
  });
  it("R6 already_paid and checkout_conflict retire the id and clear storage", async () => {
    mockInvoke.mockResolvedValueOnce(http(409, { ok: false, code: "already_paid", retailOrderId: "o" }));
    await chargeCart([MILK]); await drain(); expect(await stored()).toBeNull();
    mockInvoke.mockResolvedValueOnce(http(409, { ok: false, code: "checkout_conflict" }));
    await chargeCart([MILK]); await drain(); expect(await stored()).toBeNull();
  });
  it("R7 concurrent first Pay and restore: two kills in a row still keep ONE id", async () => {
    mockInvoke.mockResolvedValue(netFail);
    await chargeCart([MILK]); forgetCheckoutAttemptMemory(); await chargeCart([MILK]); forgetCheckoutAttemptMemory(); await chargeCart([MILK]);
    expect(new Set(ids()).size).toBe(1);
  });
});

describe("P39-7 decline / cancel keep the id; a server-canceled PaymentIntent does not", () => {
  const run = async (error: Record<string, unknown>) => {
    mockInvoke.mockResolvedValue(ok(1)); mockSheet.present.mockResolvedValueOnce({ error });
    const u = await renderCart(); await tap(u); await waitFor(() => expect(mockSheet.present).toHaveBeenCalled()); await idle(u);
    await tap(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mockSheet.present).toHaveBeenCalledTimes(2));
    return u;
  };
  it("R8 card declined (Failed + card_declined): same id on the retry, decline copy shown first", async () => {
    mockInvoke.mockResolvedValue(ok(1)); mockSheet.present.mockResolvedValueOnce({ error: { code: "Failed", stripeErrorCode: "card_declined", declineCode: "generic_decline", message: "Your card was declined." } });
    const u = await renderCart(); await tap(u);
    await waitFor(() => expect(u.queryAllByText(/declined/i).length).toBeGreaterThan(0)); await idle(u);
    await tap(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(ids()[1]).toBe(ids()[0]);
  });
  it("R9 sheet dismissed (Canceled): same id on the retry", async () => {
    await run({ code: "Canceled", message: "The payment flow has been canceled" });
    expect(ids()[1]).toBe(ids()[0]);
  });
  it("R10 generic Failed without a decline code keeps the id (the charge may have gone through)", async () => {
    await run({ code: "Failed", message: "Something went wrong" });
    expect(ids()[1]).toBe(ids()[0]);
  });
  it("R11 server-canceled PaymentIntent: timed-out copy, and the retry keeps the id", async () => {
    mockInvoke.mockResolvedValue(ok(1)); mockSheet.init.mockResolvedValueOnce({ error: { code: "Failed", stripeErrorCode: "payment_intent_unexpected_state", message: "PaymentIntent has a status of canceled" } });
    const u = await renderCart(); await tap(u);
    await waitFor(() => expect(u.queryAllByText(/timed out/i).length).toBeGreaterThan(0)); await idle(u);
    expect(u.queryByText("Order placed!")).toBeNull();
    await tap(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(ids()[1]).toBe(ids()[0]);
  });
});

describe("P39-2 success screen: the wrapper testID does not hide a tappable Pay", () => {
  const pay = async () => { mockInvoke.mockResolvedValue(ok(1)); const u = await renderCart(); await tap(u); await waitFor(() => expect(u.queryByText("Order placed!")).not.toBeNull()); return u; };
  it("R12 after success: no Pay button, cart already cleared, Done is not a second Pay", async () => {
    const u = await pay();
    expect(Object.keys(useCart.getState().items).length).toBe(0);          // cleared synchronously, before any Done tap
    expect(u.queryByText("Pay")).toBeNull();
    expect(u.queryByTestId("cart-pay")).toBeNull();
    const before = mockInvoke.mock.calls.length;
    await fireEvent.press(u.getByTestId("cart-done")); await fireEvent.press(u.getByTestId("cart-done")); await drain();
    expect(mockInvoke.mock.calls.length).toBe(before); expect(mockSheet.present).toHaveBeenCalledTimes(1);
  });
  it("R13 Done (cart-done) goes back once and leaves the cart empty", async () => {
    const u = await pay(); mockBack.mockClear();
    await fireEvent.press(u.getByTestId("cart-done"));
    expect(mockBack).toHaveBeenCalledTimes(1); expect(Object.keys(useCart.getState().items).length).toBe(0);
  });
  it("R14 a NEW cart after success starts a fresh checkout and Pay is real again (not masked by the wrapper)", async () => {
    const u = await pay(); await u.unmount();
    mockInvoke.mockClear(); useCart.setState({ items: { wm1: 1 } });
    const u2 = await renderCart(); expect(u2.queryByText("Pay")).not.toBeNull();
    await tap(u2); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    expect(ids()[0]).toMatch(UUID_V4);
  });
});

describe("P39-5 timeout", () => {
  it("R15 hung request: aborts after the timeout, shows the network copy, releases Pay, keeps the SAME id; the late response is ignored", async () => {
    setCheckoutTimeoutForTests(60);
    let late: (v: unknown) => void = () => {}; let signal: AbortSignal | undefined;
    mockInvoke.mockImplementationOnce((_n: string, opts: { signal?: AbortSignal }) => { signal = opts.signal; return new Promise((r) => { late = r; }); }).mockResolvedValueOnce(ok(2));
    const u = await renderCart(); await tap(u);
    await waitFor(() => expect(u.queryAllByText(/reach payments/i).length).toBeGreaterThan(0)); await idle(u);
    expect(signal?.aborted).toBe(true);
    late(ok(1)); await drain();
    expect(u.queryByText("Order placed!")).toBeNull(); expect(mockSheet.present).not.toHaveBeenCalled();   // the stale response must not open a sheet
    await tap(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(ids()[1]).toBe(ids()[0]);
  });
});
