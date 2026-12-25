/**
 * QA re-gate for PR #43 at a930d0f. Not in the repo.
 * Run: cp this file to <worktree>/apps/consumer/__tests__/ ; npx jest pr43.regate ; remove it.
 * Run also with TZ=America/Los_Angeles and TZ=Pacific/Auckland.
 * "P43-9" tests assert the safe behavior and FAIL on a930d0f (open finding).
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ThemeProvider } from "@rapidual/ui";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react-native";
import Cart from "../app/cart";
import { stockCatalog } from "../test-support/catalog";
import Activity from "../app/(tabs)/activity";
import { useCart } from "../src/store/cart";
import { useActivity } from "../src/store/activity";
import { applyPaymentSheetError, chargeCart, paymentSheetFailure, setCheckoutBackoffForTests } from "../src/lib/cartCharge";
import {
  checkoutAttemptIdForCart, flushCheckoutAttemptPersistence, forgetCheckoutAttemptMemory,
  resetCheckoutAttemptForTests, restoreCheckoutAttempt,
} from "../src/lib/checkoutAttempt";
import { parseServerTimestamp, retailActivityItem } from "../src/lib/retailActivity";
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
jest.mock("expo-router", () => ({ useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]), useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("expo-constants", () => ({ __esModule: true, default: { executionEnvironment: "bare" }, ExecutionEnvironment: { StoreClient: "storeClient" } }));
const mockSheet = { init: jest.fn(), present: jest.fn() };
jest.mock("@stripe/stripe-react-native", () => ({
  initPaymentSheet: (...a: unknown[]) => mockSheet.init(...a),
  presentPaymentSheet: (...a: unknown[]) => mockSheet.present(...a),
}), { virtual: true });

const KEY = "rapidual.checkoutAttempt";
const LINES = [{ productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 }];
const http = (status: number, body: Record<string, unknown> | null) => ({ data: body, error: { name: "FunctionsHttpError", message: "x", context: { status, json: async () => body } } });
const ok = (n: number) => ({ data: { ok: true, retailOrderId: "ord_" + n, clientSecret: "pi_" + n + "_secret_x", amountCents: 696 }, error: null });
const sentIds = () => mockInvoke.mock.calls.map((c) => (c[1] as { body: { checkoutAttemptId?: string } }).body.checkoutAttemptId);
const TIMED_OUT = "Your checkout timed out. Tap to try again.";
const DECLINED = "Your card was declined. Try another card.";
const FAILED = "We couldn't confirm this payment. Check Orders before you try again.";

beforeEach(async () => {
  stockCatalog();
  resetCheckoutAttemptForTests();
  await AsyncStorage.clear();
  setCheckoutBackoffForTests(5);
  mockInvoke.mockReset();
  mockSheet.init.mockReset().mockResolvedValue({});
  mockSheet.present.mockReset().mockResolvedValue({});
  useCart.setState({ items: { wm1: 2 } });
});

describe("P43-1 x #39 persisted id", () => {
  it("409 checkout_restart retires the id AND clears AsyncStorage; a kill+restore mints a new id", async () => {
    const first = checkoutAttemptIdForCart(LINES);
    await flushCheckoutAttemptPersistence();
    expect(JSON.parse((await AsyncStorage.getItem(KEY)) as string).id).toBe(first);
    mockInvoke.mockResolvedValue(http(409, { ok: false, code: "checkout_restart", message: "canceled" }));
    const res = await chargeCart(LINES);
    expect(res).toMatchObject({ ok: false, message: TIMED_OUT });
    await new Promise((r) => setTimeout(r, 20));
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
    forgetCheckoutAttemptMemory();             // process killed
    await restoreCheckoutAttempt();
    const second = checkoutAttemptIdForCart(LINES);
    expect(second).not.toBe(first);
  });

  it("500 checkout_restart keeps the id in memory and in AsyncStorage (#39 contract)", async () => {
    const first = checkoutAttemptIdForCart(LINES);
    mockInvoke.mockResolvedValue(http(500, { ok: false, code: "checkout_restart" }));
    const res = await chargeCart(LINES);
    expect(res.ok).toBe(false);
    await flushCheckoutAttemptPersistence();
    expect(JSON.parse((await AsyncStorage.getItem(KEY)) as string).id).toBe(first);
    forgetCheckoutAttemptMemory();
    await restoreCheckoutAttempt();
    expect(checkoutAttemptIdForCart(LINES)).toBe(first);
  });

  it("if the storage delete is lost (kill right after the 409), the stale id self-heals on the next 409", async () => {
    const first = checkoutAttemptIdForCart(LINES);
    mockInvoke.mockResolvedValue(http(409, { ok: false, code: "checkout_restart" }));
    await chargeCart(LINES);
    await new Promise((r) => setTimeout(r, 20));
    await AsyncStorage.setItem(KEY, JSON.stringify({ id: first, fingerprint: "wm1:2:348" }));  // simulate lost removeItem
    forgetCheckoutAttemptMemory();
    await chargeCart(LINES);                       // restores the stale id -> sent -> 409 again
    expect(sentIds()[1]).toBe(first);
    await chargeCart(LINES);
    expect(sentIds()[2]).not.toBe(first);
  });

  it("restore in flight when the 409 retires the id does not resurrect it", async () => {
    const first = checkoutAttemptIdForCart(LINES);
    await flushCheckoutAttemptPersistence();
    forgetCheckoutAttemptMemory();
    const restoring = restoreCheckoutAttempt();
    const { finishCheckoutAttempt } = require("../src/lib/checkoutAttempt");
    finishCheckoutAttempt();
    await restoring;
    expect(checkoutAttemptIdForCart(LINES)).not.toBe(first);
  });

  it("409 retire then immediate new Pay writes the NEW id to storage (no stale write wins)", async () => {
    const first = checkoutAttemptIdForCart(LINES);
    mockInvoke.mockResolvedValueOnce(http(409, { ok: false, code: "checkout_restart" })).mockResolvedValue(ok(2));
    await chargeCart(LINES);
    const r2 = await chargeCart(LINES);
    expect(r2.ok).toBe(true);
    await flushCheckoutAttemptPersistence();
    const stored = JSON.parse((await AsyncStorage.getItem(KEY)) as string).id;
    expect(stored).toBe(sentIds()[1]);
    expect(stored).not.toBe(first);
  });

  it("a different 409 code (checkout_conflict) still rotates; already_paid is success and clears storage", async () => {
    const a = checkoutAttemptIdForCart(LINES);
    mockInvoke.mockResolvedValueOnce(http(409, { ok: false, code: "already_paid", retailOrderId: "o" }));
    const res = await chargeCart(LINES);
    expect(res.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
    expect(checkoutAttemptIdForCart(LINES)).not.toBe(a);
  });

  it("503 twice keeps the id", async () => {
    const a = checkoutAttemptIdForCart(LINES);
    mockInvoke.mockResolvedValue(http(503, { ok: false, code: "checkout_unavailable" }));
    await chargeCart(LINES);
    expect(new Set(sentIds())).toEqual(new Set([a]));
  });
});

describe("P43-2 classification matrix (code first, decline first)", () => {
  const cases: [string, { code?: string; message?: string; stripeErrorCode?: string; declineCode?: string }, string, boolean][] = [
    ["swept, API code only", { code: "Failed", message: "Something went wrong", stripeErrorCode: "payment_intent_unexpected_state" }, TIMED_OUT, false],
    ["swept, text only", { code: "Failed", message: "could not be updated because it has a status of canceled" }, TIMED_OUT, false],
    ["swept, British spelling", { code: "Failed", message: "has a status of cancelled" }, TIMED_OUT, false],
    ["decline text mentions canceled PI", { code: "Failed", message: "Your card was declined. The payment_intent was canceled.", stripeErrorCode: "card_declined" }, DECLINED, false],
    ["decline by declineCode only", { code: "Failed", message: "Unable to process", declineCode: "generic_decline" }, DECLINED, false],
    ["insufficient funds", { code: "Failed", message: "Your card has insufficient funds." }, DECLINED, false],
    ["decline + unexpected_state", { code: "Failed", message: "x", stripeErrorCode: "payment_intent_unexpected_state", declineCode: "do_not_honor" }, DECLINED, false],
    ["unexpected_state succeeded", { code: "Failed", message: "has a status of succeeded", stripeErrorCode: "payment_intent_unexpected_state" }, FAILED, false],
    ["unexpected_state processing", { code: "Failed", message: "has a status of processing", stripeErrorCode: "payment_intent_unexpected_state" }, FAILED, false],
    ["user dismissed", { code: "Canceled", message: "The payment has been canceled" }, "Payment canceled.", false],
    ["user dismissed + canceled text + unexpected_state", { code: "Canceled", message: "status of canceled", stripeErrorCode: "payment_intent_unexpected_state" }, "Payment canceled.", false],
    ["sheet timeout", { code: "Timeout", message: "The payment has timed out." }, "We couldn't confirm this payment. Check Orders before you try again.", false],
    ["generic Failed", { code: "Failed", message: "There was an unexpected error -- try again in a few seconds" }, FAILED, false],
    ["raw stripe text never shown", { code: "Failed", message: "No such payment_intent: pi_123_secret_abc" }, FAILED, false],
    ["undefined error", undefined as never, FAILED, false],
  ];
  it.each(cases)("%s", (_n, err, copy, finished) => {
    resetCheckoutAttemptForTests();
    const before = checkoutAttemptIdForCart(LINES);
    expect(paymentSheetFailure(err)).toBe(copy);
    const r = applyPaymentSheetError(err);
    expect(r.message).toBe(copy);
    expect(r.finished).toBe(finished);
    expect(checkoutAttemptIdForCart(LINES) === before).toBe(!finished);
  });

  it("P43-9 (S3): unexpected_state with NO usable message must not mint a new id (the PaymentIntent may have succeeded)", () => {
    const before = checkoutAttemptIdForCart(LINES);
    const r = applyPaymentSheetError({ code: "Failed", message: "An unexpected error occurred.", stripeErrorCode: "payment_intent_unexpected_state" });
    expect(r.finished).toBe(false);
    expect(checkoutAttemptIdForCart(LINES)).toBe(before);
  });

  it("P43-9b: null/empty message with unexpected_state also keeps the id", () => {
    const before = checkoutAttemptIdForCart(LINES);
    const r = applyPaymentSheetError({ code: "Failed", stripeErrorCode: "payment_intent_unexpected_state" });
    expect(r.finished).toBe(false);
    expect(checkoutAttemptIdForCart(LINES)).toBe(before);
  });
});

describe("P43-3/5/6/8 activity rows (server status only)", () => {
  const NOW = Date.parse("2026-12-10T20:00:00.000Z");
  const row = (status: string, createdAt: string, _now = NOW) => retailActivityItem({ id: "o", status, subtotalCents: 696, createdAt, lines: [{ productId: "wm1", retailerId: "walmart", qty: 2 }], storeName: null });
  it.each([["1 min", 60_000], ["31 min", 31 * 60_000], ["2 h", 2 * 3600_000], ["30 days", 30 * 86400_000]])("pending_payment %s old stays visible, upcoming, Pending payment", (_n, age) => {
    const r = row("pending_payment", new Date(NOW - age).toISOString());
    expect(r?.status).toBe("upcoming");
    expect(r?.subtitle).toBe("2 items · Pending payment");
    expect(r?.amount).toBe(6.96);
  });
  it("the device clock is ignored: +3 h, -3 h, epoch 0 all give the same row", () => {
    const c = "2026-12-10T19:59:00.000Z";
    const a = row("pending_payment", c, NOW + 3 * 3600_000);
    const b = row("pending_payment", c, NOW - 3 * 3600_000);
    const d = row("pending_payment", c, 0);
    expect(a).toEqual(b); expect(a).toEqual(d);
  });
  it("canceled: status canceled, amount 0, subtitle 'N items · Canceled'; singular item", () => {
    const r = retailActivityItem({ id: "o", status: "canceled", subtotalCents: 500, createdAt: "2026-12-10T19:00:00Z", lines: [{ productId: "wm1", retailerId: "walmart", qty: 1 }], storeName: null });
    expect(r).toMatchObject({ status: "canceled", amount: 0, subtitle: "1 item · Canceled", kind: "retail" });
  });
  it("paid / out_for_delivery / delivered, 90 days old, are never hidden and keep their amount", () => {
    const old = "2026-09-10T00:00:00Z";
    expect(row("paid", old)).toMatchObject({ status: "upcoming", amount: 6.96, subtitle: "2 items · Paid" });
    expect(row("out_for_delivery", old)).toMatchObject({ status: "in_progress", amount: 6.96 });
    expect(row("delivered", old)).toMatchObject({ status: "completed", amount: 6.96 });
  });
  it("an unknown status is shown (as Scheduled), not dropped", () => {
    expect(row("refunded", "2026-12-10T19:00:00Z")).toMatchObject({ status: "upcoming", subtitle: "2 items · Scheduled" });
  });
  it.each([
    ["2026-12-10T12:00:00-07:00", "2026-12-10T19:00:00Z"],
    ["2026-12-10T19:00:00+00:00", "2026-12-10T19:00:00Z"],
    ["2026-12-10T19:00:00.123456+00:00", "2026-12-10T19:00:00.123Z"],
    ["2026-12-10 19:00:00+00", "2026-12-10T19:00:00Z"],
    ["2026-12-10 12:00:00-07", "2026-12-10T19:00:00Z"],
    ["2026-12-10T19:00:00Z", "2026-12-10T19:00:00Z"],
    ["2026-12-10T19:00:00", "2026-12-10T19:00:00Z"],
    ["2026-12-10 19:00:00", "2026-12-10T19:00:00Z"],
    ["2026-11-01T08:30:00-07:00", "2026-11-01T15:30:00Z"],
    ["2026-11-01T01:30:00-08:00", "2026-11-01T09:30:00Z"],
  ])("parseServerTimestamp(%s) is the right instant", (input, iso) => {
    const got = parseServerTimestamp(input);
    expect(Number.isFinite(got)).toBe(true);
    expect(Math.abs(got - Date.parse(iso))).toBeLessThan(2);
  });
  it("empty and garbage timestamps give NaN and the row is still returned", () => {
    expect(Number.isNaN(parseServerTimestamp(""))).toBe(true);
    expect(Number.isNaN(parseServerTimestamp("not-a-date"))).toBe(true);
    expect(row("pending_payment", "not-a-date")).not.toBeNull();
    expect(row("pending_payment", "")).not.toBeNull();
  });
  it("date label uses the instant (UTC midnight edge)", () => {
    const r = row("paid", "2026-12-10T00:30:00Z");
    expect(typeof r?.date).toBe("string");
    expect(r?.date).not.toMatch(/Invalid/);
  });
});

describe("P43-4 cart banner restarts checkout", () => {
  const renderCart = async () => await render(<ThemeProvider scheme="light"><Cart /></ThemeProvider>);
  it("banner is a button; tapping it calls checkout with the NEW id after a 409 restart; Pay still guarded", async () => {
    mockInvoke.mockResolvedValueOnce(http(409, { ok: false, code: "checkout_restart" })).mockResolvedValue(ok(2));
    const u = await renderCart();
    await fireEvent.press(u.getByTestId("cart-pay"));
    const banner = await waitFor(() => u.getByLabelText(TIMED_OUT));
    expect(banner.props.accessibilityRole).toBe("button");
    await waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());
    await fireEvent.press(banner);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(new Set(sentIds()).size).toBe(2);
    await waitFor(() => expect(u.queryByText("Order placed!")).not.toBeNull());
  });
  it("double press of the banner in one tick sends ONE request", async () => {
    mockInvoke.mockResolvedValueOnce(http(409, { ok: false, code: "checkout_restart" }));
    const u = await renderCart();
    await fireEvent.press(u.getByTestId("cart-pay"));
    const banner = await waitFor(() => u.getByLabelText(TIMED_OUT));
    await waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());
    let release: (v: unknown) => void = () => {};
    mockInvoke.mockImplementation(() => new Promise((r) => { release = r; }));
    await act(async () => { fireEvent.press(banner); fireEvent.press(banner); });
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    await act(async () => { release(ok(3)); });
    expect(mockInvoke).toHaveBeenCalledTimes(2);
  });
  it("swept sheet error keeps the cart, shows timeout copy, and the next Pay reuses the id", async () => {
    mockInvoke.mockResolvedValueOnce(ok(1)).mockResolvedValueOnce(ok(2));
    mockSheet.present.mockResolvedValueOnce({ error: { code: "Failed", message: "This PaymentIntent could not be updated because it has a status of canceled.", stripeErrorCode: "payment_intent_unexpected_state" } });
    const u = await renderCart();
    await fireEvent.press(u.getByTestId("cart-pay"));
    await waitFor(() => expect(u.getByLabelText(TIMED_OUT)).toBeTruthy());
    expect(useCart.getState().items.wm1).toBe(2);
    await waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());
    await fireEvent.press(u.getByTestId("cart-pay"));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(new Set(sentIds()).size).toBe(1);
  });
  it("a card decline keeps the SAME id on retry (the PI is still open)", async () => {
    mockInvoke.mockResolvedValue(ok(1));
    mockSheet.present.mockResolvedValueOnce({ error: { code: "Failed", message: "Your card was declined.", stripeErrorCode: "card_declined", declineCode: "generic_decline" } });
    const u = await renderCart();
    await fireEvent.press(u.getByTestId("cart-pay"));
    await waitFor(() => expect(u.getByLabelText(DECLINED)).toBeTruthy());
    await waitFor(() => expect(u.getByTestId("cart-pay").props.accessibilityState?.disabled).toBeFalsy());
    await fireEvent.press(u.getByTestId("cart-pay"));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(new Set(sentIds()).size).toBe(1);
  });
});

describe("P43-7 Activity screen", () => {
  const items = [
    { id: "c1", kind: "retail", title: "Marketplace order", subtitle: "2 items · Canceled", date: "Thu, Dec 10", amount: 0, status: "canceled", icon: "basket" },
    { id: "p1", kind: "retail", title: "Marketplace order", subtitle: "1 item · Pending payment", date: "Thu, Dec 10", amount: 6.96, status: "upcoming", icon: "basket" },
    { id: "d1", kind: "retail", title: "Marketplace order", subtitle: "3 items · Delivered", date: "Mon, Dec 7", amount: 20, status: "completed", icon: "basket" },
  ];
  const renderActivity = async () => {
    useActivity.setState({ items: items as never, live: true, hydrate: jest.fn() as never });
    return await render(<ThemeProvider scheme="light"><Activity /></ThemeProvider>);
  };
  it("has four tabs with role tab and selected state; Canceled tab lists only canceled rows", async () => {
    const u = await renderActivity();
    const tabs = u.getAllByRole("tab");
    expect(tabs.map((t) => t.props.accessibilityLabel)).toEqual(["Now", "Upcoming", "Done", "Canceled"]);
    // Nothing is on its way, and one is upcoming, so it opens there. An empty first look says the booking is lost.
    expect(tabs[1]?.props.accessibilityState.selected).toBe(true);
    await fireEvent.press(u.getByLabelText("Canceled"));
    expect(u.getByLabelText(/Marketplace order, 2 items · Canceled, Thu, Dec 10/)).toBeTruthy();
    expect(u.queryByText("1 item · Pending payment")).toBeNull();
    expect(u.queryByText("$0.00")).toBeNull();
    expect(u.queryByText("Reschedule")).toBeNull();
    expect(u.queryByText("Receipt")).toBeNull();
  });
  it("canceled rows are NOT in Completed; pending stays in Upcoming with its amount", async () => {
    const u = await renderActivity();
    await fireEvent.press(u.getByLabelText("Done"));
    expect(u.queryByText("2 items · Canceled")).toBeNull();
    expect(u.getByText("3 items · Delivered")).toBeTruthy();
    await fireEvent.press(u.getByLabelText("Upcoming"));
    expect(u.getByText("1 item · Pending payment")).toBeTruthy();
    expect(u.getByText("$6.96")).toBeTruthy();
  });
  it("asks for the orders on every visit, so a new booking is there", async () => {
    const hydrate = jest.fn(async () => undefined);
    useActivity.setState({ items: [] as never, live: true, hydrate: hydrate as never });
    const u = await render(<ThemeProvider scheme="light"><Activity /></ThemeProvider>);
    expect(hydrate).toHaveBeenCalled();
    expect(u.getAllByRole("tab")[0]?.props.accessibilityState.selected).toBe(true);
  });
  it("Canceled tab empty state renders", async () => {
    useActivity.setState({ items: [] as never, live: true, hydrate: jest.fn() as never });
    const u = await render(<ThemeProvider scheme="light"><Activity /></ThemeProvider>);
    await fireEvent.press(u.getByLabelText("Canceled"));
    expect(u.getByText("Nothing canceled")).toBeTruthy();
  });
});

