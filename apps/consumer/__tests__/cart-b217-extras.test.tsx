/**
 * PR #39 QA extras (B-217 / R-10 cart failure cases J2-J5, plus the C1 persistence and cart-clear gaps found in review).
 * Drop into apps/consumer/__tests__/. Same mocks and RNTL 14 rules as cart-checkout-attempt.j1.test.tsx:
 * render, fireEvent, unmount and act are all awaited.
 * "it.failing" = a defect found in review (P39-n). When Engineering fixes it, change it.failing to it.
 */
import { ThemeProvider } from "@rapidual/ui";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react-native";
import Cart from "../app/cart";
import { stockCatalog } from "../test-support/catalog";
import { useCart } from "../src/store/cart";
import { checkoutAttemptIdForCart, flushCheckoutAttemptPersistence, forgetCheckoutAttemptMemory, resetCheckoutAttemptForTests, restoreCheckoutAttempt } from "../src/lib/checkoutAttempt";
import { setCheckoutBackoffForTests } from "../src/lib/cartCharge";
configure({ asyncUtilTimeout: 3000 });

jest.mock("@react-native-async-storage/async-storage", () => require("@react-native-async-storage/async-storage/jest/async-storage-mock"));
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

const ok = (n: number) => ({ data: { ok: true, retailOrderId: "ord_" + n, clientSecret: "pi_" + n + "_secret_x", amountCents: 696 }, error: null });
const http = (status: number, body: Record<string, unknown> | null) => ({ data: body, error: { name: "FunctionsHttpError", message: "x", context: { status } } });
const sentIds = () => mockInvoke.mock.calls.map((c) => (c[1] as { body: { checkoutAttemptId?: string } }).body.checkoutAttemptId);
const renderCart = async () => await render(<ThemeProvider scheme="light"><Cart /></ThemeProvider>);
const tap = async (u: Awaited<ReturnType<typeof renderCart>>) => { await fireEvent.press(u.getByTestId("cart-pay")); };
const idle = (u: Awaited<ReturnType<typeof renderCart>>) => waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());
const kept = () => expect(useCart.getState().items.wm1).toBe(2);

beforeEach(() => {
  stockCatalog();
  resetCheckoutAttemptForTests(); setCheckoutBackoffForTests(5);
  mockInvoke.mockReset(); mockBack.mockReset();
  mockSheet.init.mockReset().mockResolvedValue({}); mockSheet.present.mockReset().mockResolvedValue({});
  useCart.setState({ items: { wm1: 2 } });
});

describe("B-217 failure cases: error shown, cart kept, never 'Order placed!', Pay usable again", () => {
  it.each([
    ["not_configured (200 body)", { data: { ok: false, code: "not_configured", message: "Stripe is not configured" }, error: null }],
    ["404 function missing", http(404, null)],
    ["relay error", { data: null, error: { name: "FunctionsRelayError", message: "relay" } }],
    ["500", http(500, { ok: false, message: "boom" })],
    ["502 from the gateway", http(502, null)],
    ["504 from the gateway", http(504, null)],
    ["200 with no clientSecret", { data: { ok: true, retailOrderId: "o" }, error: null }],
    ["fetch throws", () => Promise.reject(new Error("socket hang up"))],
  ])("J1/J2 %s", async (_n, response) => {
    mockInvoke.mockImplementation(() => (typeof response === "function" ? (response as () => unknown)() : response));
    const u = await renderCart(); await tap(u);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalled()); await idle(u);
    expect(u.queryByText("Order placed!")).toBeNull(); kept();
    expect(mockSheet.present).not.toHaveBeenCalled();
    expect(u.queryAllByText(/charged|try again|reach payments|didn't go through|isn't available|busy/i).length).toBeGreaterThan(0);
    expect(JSON.stringify(u.toJSON())).not.toMatch(/_secret_/);
  });

  it.each([
    ["declined (Failed)", { code: "Failed", message: "Your card was declined." }, /declined/i],
    ["canceled sheet", { code: "Canceled", message: "The payment flow has been canceled" }, /canceled/i],
    ["timeout", { code: "Timeout", message: "t" }, /couldn't confirm this payment/i],
  ])("J4 PaymentSheet %s: message shown, cart kept, no placed", async (_n, error, text) => {
    mockInvoke.mockResolvedValue(ok(1)); mockSheet.present.mockResolvedValue({ error });
    const u = await renderCart(); await tap(u);
    await waitFor(() => expect(mockSheet.present).toHaveBeenCalled()); await idle(u);
    expect(u.queryByText("Order placed!")).toBeNull(); kept(); expect(u.queryAllByText(text).length).toBeGreaterThan(0);
  });

  it("J4b the sheet throws (native module error): guard released, message shown, cart kept", async () => {
    mockInvoke.mockResolvedValue(ok(1)); mockSheet.init.mockRejectedValue(new Error("native module exploded"));
    const u = await renderCart(); await tap(u);
    await waitFor(() => expect(mockSheet.init).toHaveBeenCalled()); await idle(u);
    expect(u.queryByText("Order placed!")).toBeNull(); kept();
    await tap(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));   // not stuck: second tap goes through
  });

  it("J4c guard released on EVERY path: after 10 mixed failures one tap still sends exactly one request", async () => {
    const responses = [http(500, null), { data: null, error: { name: "FunctionsFetchError", message: "n" } }, http(409, { ok: false, code: "checkout_conflict" }), http(400, { ok: false, code: "route_invalid" }), http(503, null), http(503, null), http(500, { ok: false, code: "checkout_restart" }), { data: { ok: false, code: "not_configured" }, error: null }, http(400, { ok: false, code: "idempotency_key_invalid" })];
    mockInvoke.mockImplementation(() => responses.shift() ?? ok(9));
    const u = await renderCart();
    for (let i = 0; i < 7; i += 1) { await tap(u); await idle(u); }
    const before = mockInvoke.mock.calls.length;
    await tap(u); await waitFor(() => expect(mockInvoke.mock.calls.length).toBeGreaterThan(before)); await idle(u);
    expect(u.queryByText("Order placed!")).toBeNull() ; kept();
  });
});

describe("J5 success and the cart after it", () => {
  it("J5 success: Order placed!, cart cleared (after the 1.2 s timer)", async () => {
    mockInvoke.mockResolvedValue(ok(1));
    const u = await renderCart(); await tap(u);
    await waitFor(() => expect(u.queryByText("Order placed!")).not.toBeNull());
    await waitFor(() => expect(Object.keys(useCart.getState().items).length).toBe(0), { timeout: 3000 });
  });

  it("P39-2: tapping Done right after 'Order placed!' (before 1.2 s) must still clear the paid cart", async () => {
    mockInvoke.mockResolvedValue(ok(1));
    const u = await renderCart(); await tap(u);
    await waitFor(() => expect(u.queryByText("Order placed!")).not.toBeNull());
    await fireEvent.press(u.getByTestId("cart-done"));
    await u.unmount();
    await new Promise((r) => setTimeout(r, 1500));
    expect(Object.keys(useCart.getState().items).length).toBe(0);   // fails: the paid cart is still there
  });

  it("P39-2b: the Cart screen is closed while the request is in flight, then the payment succeeds: the paid cart must be cleared", async () => {
    let release: (v: unknown) => void = () => {};
    mockInvoke.mockImplementation(() => new Promise((r) => { release = r; }));
    const u = await renderCart(); await tap(u);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalled());
    await u.unmount();                              // user swipes back while "Processing…"
    await act(async () => { release(ok(1)); });
    await waitFor(() => expect(mockSheet.present).toHaveBeenCalled());   // the sheet still opens and the card is charged
    await new Promise((r) => setTimeout(r, 300));
    expect(Object.keys(useCart.getState().items).length).toBe(0);        // fails: cart kept, id retired -> next Pay is a second charge
  });
});

describe("C1 persistence across an app kill", () => {
  it("P39-1: the attempt id for a pending cart survives an app restart (kill mid-checkout), so Pay after relaunch reuses it", async () => {
    // Contract only: a relaunch is a fresh module registry. The cart is persisted in AsyncStorage but the id is not.
    // Engineering: persist {id, fingerprint} (AsyncStorage) when minted, restore before the first Pay, delete it on paid/canceled/cart change.
    // Adapt this test to your restore API. The end-to-end proof (two charges for one cart) is e2e/cart-e2e.test.tsx K1.
    const lines = [{ productId: "wm1", qty: 2, unitPriceCents: 348 }];
    const first = checkoutAttemptIdForCart(lines);
    await flushCheckoutAttemptPersistence();
    forgetCheckoutAttemptMemory();
    await restoreCheckoutAttempt();
    const second = checkoutAttemptIdForCart(lines);
    expect(second).toBe(first);
  });

  it("J-5xx: 500 / 502 / network keep the id across taps (C1)", async () => {
    mockInvoke.mockResolvedValueOnce(http(500, null)).mockResolvedValueOnce(http(502, null)).mockResolvedValueOnce({ data: null, error: { name: "FunctionsFetchError", message: "x" } }).mockResolvedValueOnce(ok(1));
    const u = await renderCart();
    for (let i = 0; i < 3; i += 1) { await tap(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(i + 1)); await idle(u); }
    await tap(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(4));
    expect(new Set(sentIds()).size).toBe(1);
  });
});

describe("web build (payments.web)", () => {
  it("W1 never reports success and never shows a sheet; backend error is an error", async () => {
    const { presentCartPayment } = require("../src/lib/payments.web");
    const line = [{ productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 }];
    mockInvoke.mockResolvedValueOnce(ok(1)); let r = await presentCartPayment(line);
    expect(r.ok).toBe(false); expect(r.message).toMatch(/Rapidual app/);
    mockInvoke.mockResolvedValueOnce({ data: null, error: { name: "FunctionsFetchError", message: "x" } }); r = await presentCartPayment(line);
    expect(r.ok).toBe(false);
  });
  it("P39-3: web must fail BEFORE calling stripe-charge-cart (the call creates an order and a PaymentIntent nobody can pay)", async () => {
    const { presentCartPayment } = require("../src/lib/payments.web");
    mockInvoke.mockResolvedValue(ok(1));
    await presentCartPayment([{ productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 }]);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
