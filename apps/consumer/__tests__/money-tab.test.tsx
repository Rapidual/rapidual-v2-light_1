import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? (mockAnswers[name] instanceof Error ? { data: null, error: { message: (mockAnswers[name] as Error).message, hint: "said" }, status: 500 } : { data: mockAnswers[name], error: null, status: 200 }) : { data: null, error: { message: "no" }, status: 404 }));
const mockInvoke = jest.fn(async (..._a: unknown[]): Promise<{ data: unknown; error: unknown }> => ({ data: { ok: true }, error: null }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a), functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, storage: { from: () => ({}) } } }));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, navigate: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
jest.mock("@/store/online", () => ({ useOnline: (pick: (s: { online: boolean }) => unknown) => pick({ online: true }), useTryAgain: () => undefined, useOnReconnect: () => undefined }));
const mockOps = { ready: true, roles: { admin: true }, drivers: [], assignStop: jest.fn() };
jest.mock("@/staff/store/manifest", () => ({ useOps: Object.assign((pick: (s: typeof mockOps) => unknown) => pick(mockOps), { getState: () => mockOps }) }));

import OpsRoom from "../app/(admin)/room";
import { readWatch, stripeLink } from "@/admin/moneyWatch";

const problem = (over = {}) => ({ key: "hold_left:pi_1", kind: "hold_left", urgent: false, intent_id: "pi_1", order_id: "o1", shop_order_id: null, ours: 2799, theirs: null, due_at: null, since: "2026-12-26T18:00:00Z", refund_id: null, detail: null, name: "Casey", phone: "9495550100", code: "AB12", request_id: null, reason: null, note: null, ...over });
const watch = (over = {}) => ({ on: true, checked_at: "2026-12-26T18:00:00Z", live: false, holds: 3, waiting: 0, problems: [problem()], ...over });
const open = async () => { await render(<OpsRoom />); await fireEvent.press(await screen.findByTestId("segment-money")); };
beforeEach(() => { jest.clearAllMocks(); for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; mockAnswers.ops_room = { on: true, now: new Date().toISOString(), amber_minutes: 45, stops: [], to_buy: [], reports: [] }; mockInvoke.mockImplementation(async () => ({ data: { ok: true }, error: null })); });

describe("money that needs someone", () => {
  it("isn't there until it's turned on, and says so when it didn't load", async () => {
    mockAnswers.money_watch = { on: false };
    const { unmount } = await render(<OpsRoom />);
    await screen.findByTestId("room-screen");
    expect(screen.queryByTestId("segment-money")).toBeNull();
    await unmount();
    mockAnswers.money_watch = new Error("down");
    await open();
    expect(screen.getByTestId("money-error")).toBeOnTheScreen();
  });
  it("never hides one it can't read", () => {
    expect(readWatch(watch({ problems: [problem(), { kind: "something_new", key: "x" }] }))).toBeNull();
    expect(readWatch(watch({ holds: null }))).toBeNull();
  });
  it("lets go of a hold after a last look, and asks again what's left", async () => {
    mockAnswers.money_watch = watch();
    await open();
    expect(screen.getByTestId("segment-money")).toHaveTextContent("Money, 1");
    await fireEvent.press(screen.getByTestId("money-release-hold_left-pi_1"));
    expect(mockInvoke).not.toHaveBeenCalled();
    mockAnswers.money_watch = watch({ problems: [] });
    await act(async () => { await fireEvent.press(screen.getByTestId("money-confirm-yes")); });
    expect(mockInvoke).toHaveBeenCalledWith("stripe-watch", { body: { action: "release", intentId: "pi_1" } });
    expect(await screen.findByTestId("money-clear")).toBeOnTheScreen();
  });
  it("says why when Stripe won't, and keeps it there", async () => {
    mockAnswers.money_watch = watch();
    mockInvoke.mockImplementation(async () => ({ data: null, error: { context: { json: async () => ({ ok: false, message: "The card was already charged. Refund it instead." }) } } }));
    await open();
    await fireEvent.press(screen.getByTestId("money-release-hold_left-pi_1"));
    await act(async () => { await fireEvent.press(screen.getByTestId("money-confirm-yes")); });
    expect(screen.getByTestId("money-said-hold_left-pi_1")).toHaveTextContent("The card was already charged. Refund it instead.");
  });
  it("sends a failed refund again as the same refund", async () => {
    mockAnswers.money_watch = watch({ problems: [problem({ key: "refund:r1", kind: "refund", refund_id: "r1", detail: "expired card", ours: 500, request_id: "q1", reason: "late", note: "Came late" }), problem({ key: "refund:r2", kind: "refund", order_id: null, shop_order_id: "s1", refund_id: "r2", detail: "expired card", ours: 700 }), problem({ key: "refund:r3", kind: "refund", order_id: null, shop_order_id: "s2", refund_id: "r3", detail: "pending", ours: 800 }), problem({ key: "refund:r4", kind: "refund", refund_id: "r4", detail: "no", ours: 900 })] });
    mockAnswers.retry_shop_refund = null;
    await open();
    await fireEvent.press(screen.getByTestId("money-again-refund-r1"));
    await act(async () => { await fireEvent.press(screen.getByTestId("money-confirm-yes")); });
    expect(mockInvoke).toHaveBeenCalledWith("refund-order", { body: { orderId: "o1", cents: 500, reason: "late", note: "Came late", requestId: "q1" } });
    await fireEvent.press(screen.getByTestId("money-again-refund-r2"));
    await act(async () => { await fireEvent.press(screen.getByTestId("money-confirm-yes")); });
    expect(mockRpc).toHaveBeenCalledWith("retry_shop_refund", { p_refund: "r2" });
    // Still on its way, so there's nothing to send. One from a bag count is answered beside the count.
    expect(screen.queryByTestId("money-again-refund-r3")).toBeNull();
    expect(screen.queryByTestId("money-again-refund-r4")).toBeNull();
    await fireEvent.press(screen.getByTestId("money-reports-refund-r4"));
    expect(mockPush).toHaveBeenCalledWith("/reports");
  });
  it("shows both sides of a mismatch, and is put away only with a note", async () => {
    mockAnswers.money_watch = watch({ problems: [problem({ key: "charge:pi_1", kind: "charge", ours: 2799, theirs: 3099 }), problem({ key: "hold_ending:pi_2", kind: "hold_ending", due_at: "2026-12-27T18:00:00Z" })] });
    mockAnswers.handle_money = null;
    await open();
    expect(screen.getByLabelText("Our record, $27.99")).toBeOnTheScreen();
    expect(screen.getByLabelText("Stripe, $30.99")).toBeOnTheScreen();
    // A hold that's ending needs doing. A note won't charge it.
    expect(screen.queryByTestId("money-handle-hold_ending-pi_2")).toBeNull();
    await fireEvent.press(screen.getByTestId("money-handle-charge-pi_1"));
    await act(async () => { await fireEvent.press(screen.getByTestId("money-handled-charge-pi_1")); });
    expect(mockRpc).not.toHaveBeenCalledWith("handle_money", expect.anything());
    await fireEvent.changeText(screen.getByTestId("money-note-charge-pi_1"), " Refunded $3 ");
    await act(async () => { await fireEvent.press(screen.getByTestId("money-handled-charge-pi_1")); });
    expect(mockRpc).toHaveBeenCalledWith("handle_money", { p_key: "charge:pi_1", p_note: "Refunded $3" });
  });
  it("doesn't call it clear when Stripe was never asked", async () => {
    mockAnswers.money_watch = watch({ checked_at: null, waiting: 4, problems: [] });
    await open();
    expect(screen.getByTestId("money-unknown")).toBeOnTheScreen();
    expect(screen.queryByTestId("money-clear")).toBeNull();
    await act(async () => { await fireEvent.press(screen.getByTestId("money-check")); });
    expect(mockInvoke).toHaveBeenCalledWith("stripe-watch", { body: { action: "check" } });
  });
  it("opens test payments in Stripe's test view", () => {
    expect(stripeLink("pi_1", false)).toBe("https://dashboard.stripe.com/test/payments/pi_1");
    expect(stripeLink("pi_1", true)).toBe("https://dashboard.stripe.com/payments/pi_1");
  });
});
