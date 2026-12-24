/**
 * J1 (+ C1, C8) client spec for B-212 / PR #32. For the Software Engineer to implement against: this file is the acceptance test.
 * Drop it into apps/consumer/__tests__/ (CI job verify: pnpm --filter @rapidual/consumer test -- --ci).
 * It is RED on release/build-6 and on PR #32 (the app sends no checkoutAttemptId), and must be GREEN before B-212 can close.
 *
 * Contract it pins (server: supabase/functions/stripe-charge-cart at PR #32 440bf89):
 *  - body.checkoutAttemptId = UUID v4, created ONCE per checkout, sent on EVERY call/retry of that checkout.
 *  - Pay is guarded synchronously (a ref, not only React state): two taps in one tick -> ONE invoke.
 *  - same cart + failure (network, 500 payment_*_failed, 500 checkout_restart, 500 cancel_failed) -> retry REUSES the id.
 *  - 409 checkout_conflict (id used for a different cart) -> mint a NEW id for the next attempt.
 *  - cart edited (items or quantities change) -> NEW id (otherwise the server answers 409).
 *  - payment succeeded / order placed -> next checkout gets a NEW id.
 *  - the id survives an unmount/remount of the cart screen while the same cart is pending (app backgrounded mid-sheet).
 */
import { ThemeProvider } from "@rapidual/ui";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import Cart from "../app/cart";
import { stockCatalog } from "../test-support/catalog";
import { useCart } from "../src/store/cart";
import { resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

jest.mock("@react-native-async-storage/async-storage", () => require("@react-native-async-storage/async-storage/jest/async-storage-mock"));
const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => mockInvoke(...args) },
    from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }),
    auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  },
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("expo-constants", () => ({ __esModule: true, default: { executionEnvironment: "bare" }, ExecutionEnvironment: { StoreClient: "storeClient" } }));
const mockSheet = { init: jest.fn(), present: jest.fn() };
jest.mock("@stripe/stripe-react-native", () => ({
  initPaymentSheet: (...a: unknown[]) => mockSheet.init(...a),
  presentPaymentSheet: (...a: unknown[]) => mockSheet.present(...a),
}), { virtual: true });
jest.mock("../src/store/activity", () => ({ useActivity: { getState: () => ({ hydrate: jest.fn() }) } }));

const ok = (n: number) => ({ data: { ok: true, retailOrderId: "ord_" + n, clientSecret: "pi_" + n + "_secret_x", amountCents: 696 }, error: null });
const sentIds = () => mockInvoke.mock.calls.map((c) => (c[1] as { body: { checkoutAttemptId?: string } }).body.checkoutAttemptId);
const renderCart = async () => await render(<ThemeProvider scheme="light"><Cart /></ThemeProvider>);
// RNTL 14: fireEvent and render are async. Every call must be awaited or the act scope stays open and later renders come back empty.
const tapPay = async (utils: Awaited<ReturnType<typeof renderCart>>) => { await fireEvent.press(utils.getByTestId("cart-pay")); };

beforeEach(() => {
  stockCatalog();
  resetCheckoutAttemptForTests(); // module-level pending id must not leak between tests
  mockInvoke.mockReset();
  mockSheet.init.mockReset().mockResolvedValue({});
  mockSheet.present.mockReset().mockResolvedValue({});
  useCart.setState({ items: { wm1: 2 } });
});

describe("cart checkout attempt id (B-212 client side)", () => {
  it("C1: sends a UUID v4 checkoutAttemptId in the body", async () => {
    mockInvoke.mockResolvedValue(ok(1));
    const u = await renderCart(); await tapPay(u);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    expect(mockInvoke.mock.calls[0][0]).toBe("stripe-charge-cart");
    expect(sentIds()[0]).toMatch(UUID_V4);
  });

  it("C8/J1: three taps in the SAME tick invoke the function once (synchronous guard)", async () => {
    let release: (v: unknown) => void = () => {};
    mockInvoke.mockImplementation(() => new Promise((r) => { release = r; }));
    const u = await renderCart();
    const pay = u.getByTestId("cart-pay");
    // Three taps with NO re-render between them: React batches state updates until the OUTER act exits, so the Pay
    // button is still enabled for all three presses. Each fireEvent is awaited (RNTL 14 fireEvent is async; the original
    // spec fired them un-awaited, which leaves React 19's act scope open and breaks every later render in the file).
    await act(async () => {
      await fireEvent.press(pay);
      await fireEvent.press(pay);
      await fireEvent.press(pay);
    });
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    await act(async () => { release(ok(1)); });
    await waitFor(() => expect(mockSheet.present).toHaveBeenCalled());
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });

  it("J1: retry after a failed attempt reuses the SAME id (server error, lost response, restart)", async () => {
    mockInvoke
      .mockResolvedValueOnce({ data: null, error: { name: "FunctionsHttpError", message: "boom", context: { status: 500 } } })
      .mockResolvedValueOnce({ data: { ok: false, code: "checkout_restart", paymentCancelled: true }, error: { name: "FunctionsHttpError", context: { status: 500 } } })
      .mockResolvedValueOnce(ok(1));
    const u = await renderCart();
    for (let i = 0; i < 3; i += 1) {
      await tapPay(u);
      await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(i + 1));
      if (i < 2) await waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());
      else await waitFor(() => expect(u.getByTestId("cart-done")).toBeTruthy());
    }
    const ids = sentIds();
    expect(ids[0]).toMatch(UUID_V4);
    expect(new Set(ids).size).toBe(1);
  });

  it("J1: network failure (no response) then retry reuses the same id", async () => {
    mockInvoke.mockResolvedValueOnce({ data: null, error: { name: "FunctionsFetchError", message: "Network request failed" } }).mockResolvedValueOnce(ok(1));
    const u = await renderCart();
    await tapPay(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());
    await tapPay(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(new Set(sentIds()).size).toBe(1);
  });

  it("cart edited between attempts -> NEW id (else the server returns 409 checkout_conflict)", async () => {
    mockInvoke.mockResolvedValueOnce({ data: null, error: { name: "FunctionsHttpError", context: { status: 500 } } }).mockResolvedValueOnce(ok(2));
    const u = await renderCart();
    await tapPay(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());
    await act(async () => { useCart.getState().add("wm1"); });
    await tapPay(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    const ids = sentIds(); expect(ids[1]).toMatch(UUID_V4); expect(ids[1]).not.toBe(ids[0]);
  });

  it("409 checkout_conflict -> the next attempt uses a NEW id", async () => {
    mockInvoke.mockResolvedValueOnce({ data: { ok: false, code: "checkout_conflict" }, error: { name: "FunctionsHttpError", context: { status: 409 } } }).mockResolvedValueOnce(ok(2));
    const u = await renderCart();
    await tapPay(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());
    await tapPay(u); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    const ids = sentIds(); expect(ids[1]).not.toBe(ids[0]);
  });

  it("after a SUCCESSFUL payment the next checkout gets a NEW id", async () => {
    mockInvoke.mockResolvedValueOnce(ok(1)).mockResolvedValueOnce(ok(2));
    const u1 = await renderCart(); await tapPay(u1);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockSheet.present).toHaveBeenCalled());
    await u1.unmount(); // RNTL 14: unmount is async
    await act(async () => { useCart.setState({ items: { wm1: 2 } }); });
    const u2 = await renderCart(); await tapPay(u2);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    const ids = sentIds(); expect(ids[1]).not.toBe(ids[0]);
  });

  it("the id survives unmount/remount while the same cart is still pending (app backgrounded mid-sheet)", async () => {
    mockInvoke.mockResolvedValueOnce({ data: null, error: { name: "FunctionsFetchError", message: "x" } }).mockResolvedValueOnce(ok(1));
    const u1 = await renderCart(); await tapPay(u1); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    await u1.unmount(); // RNTL 14: unmount is async
    const u2 = await renderCart(); await tapPay(u2); await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(new Set(sentIds()).size).toBe(1);
  });

  it("no simulated success: a failed or unreachable checkout never shows 'Order placed!' (B-217 guard)", async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsFetchError", message: "Network request failed" } });
    const u = await renderCart(); await tapPay(u);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    expect(u.queryByText("Order placed!")).toBeNull();
    expect(useCart.getState().items.wm1).toBe(2);
  });

  it("an already-paid replay (server says the order is paid) is treated as success once, never presents the sheet for a succeeded PI", async () => {
    // Contract proposed in QA review PR-32 (proposed bug P-paid): server returns 409 { code: 'already_paid', retailOrderId }.
    mockInvoke.mockResolvedValueOnce({ data: { ok: false, code: "already_paid", retailOrderId: "ord_1" }, error: { name: "FunctionsHttpError", context: { status: 409 } } });
    const u = await renderCart(); await tapPay(u);
    await waitFor(() => expect(u.queryByText("Order placed!")).not.toBeNull());
    expect(mockSheet.present).not.toHaveBeenCalled();
  });
});
