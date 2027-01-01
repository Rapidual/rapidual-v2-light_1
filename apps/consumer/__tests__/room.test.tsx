import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { message: "no" }, status: 404 }));
const mockInvoke = jest.fn(async (..._a: unknown[]): Promise<{ data: unknown; error: unknown }> => ({ data: { ok: true }, error: null }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a), functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, storage: { from: () => ({}) } } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
jest.mock("@/store/online", () => ({ useOnline: (pick: (s: { online: boolean }) => unknown) => pick({ online: true }), useTryAgain: () => undefined, useOnReconnect: () => undefined }));
const mockAssign = jest.fn(async (..._a: unknown[]): Promise<string | null> => null);
const mockOps = { ready: true, roles: { admin: true }, drivers: [{ id: "d1", name: "Dana Lee", online: true }, { id: "d2", name: "Raj Pat", online: false }], assignStop: mockAssign };
jest.mock("@/staff/store/manifest", () => ({ useOps: Object.assign((pick: (s: typeof mockOps) => unknown) => pick(mockOps), { getState: () => mockOps }) }));
let mockIds = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `r${++mockIds}` }));

import OpsRoom from "../app/(admin)/room";
import { byRisk, clockOf, readRoom } from "@/admin/room";
import { ocToday } from "@/staff/lib/ocDate";

const MIN = 60_000, at = (m: number) => new Date(Date.now() + m * MIN).toISOString();
const stop = (id: string, due: number | null, over = {}) => ({ id, kind: "laundry_pickup", status: "pending", name: `Stop ${id}`, address: "1 Demand St", date: ocToday(), due_at: due === null ? null : at(due), eta_at: null, order_id: "o1", shop_order_id: null, driver_id: "d1", driver: "Dana Lee", phone: null, arrived_at: null, on_demand: false, ready: null, ...over });
const report = (over = {}) => ({ id: "p1", source: "customer", kind: "missing", details: "One mug", photo_path: null, at: at(-60), order_id: null, shop_order_id: "s1", name: "Casey", phone: null, own_form: false, refundable_cents: 2754, refunds: [], ...over });
const room = (over = {}) => ({ on: true, now: at(0), amber_minutes: 45, stops: [], to_buy: [], reports: [], ...over });
beforeEach(() => { jest.clearAllMocks(); mockIds = 0; for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; });

describe("the clock", () => {
  const now = 1_800_000_000_000, due = (m: number) => now + m * MIN;
  it("says it in words, and only calls it late when it is, or will be", () => {
    expect(clockOf({ due: due(80) }, now, 45)).toEqual({ risk: "fine", says: "1 hr 20 min left" });
    expect(clockOf({ due: due(45) }, now, 45)).toEqual({ risk: "soon", says: "45 min left" });
    expect(clockOf({ due: due(-8) }, now, 45)).toEqual({ risk: "late", says: "8 min late" });
    expect(clockOf({ due: due(-60 * 30) }, now, 45).says).toBe("1 day late");
    expect(clockOf({ due: due(90), eta: due(110) }, now, 45)).toEqual({ risk: "late", says: "On course to be 20 min late" });
    expect(clockOf({ due: null }, now, 45)).toEqual({ risk: "fine", says: "No set time" });
  });
  it("puts what needs someone first", () => {
    const list = [{ n: "none", due: null }, { n: "fine", due: due(200) }, { n: "soon", due: due(20) }, { n: "slow", due: due(120), eta: due(150) }, { n: "late", due: due(-5) }];
    expect(byRisk(list, now, 45).map((x) => x.n)).toEqual(["late", "slow", "soon", "fine", "none"]);
  });
  it("goes by the server's clock, not the phone's", () => {
    expect(readRoom({ ...room(), now: new Date(now + 5 * MIN).toISOString() }, now)?.skew).toBe(5 * MIN);
    expect(readRoom({ ...room(), now: null }, now)).toBeNull();
  });
});

describe("the war room", () => {
  it("counts what's late and due soon, and gives a stop to someone else in two taps", async () => {
    mockAnswers.ops_room = room({ stops: [stop("a", 200), stop("b", -8), stop("c", 20, { driver_id: null, driver: null, kind: "laundry_return", ready: false })], to_buy: [{ id: "s9", name: "Kim", due_at: at(10), started: false, stores: "Target", phone: null }] });
    await render(<OpsRoom />);
    expect(await screen.findByTestId("room-late")).toHaveTextContent(/1/);
    expect(screen.getByTestId("room-soon")).toHaveTextContent(/2/);
    // One list, stops and stores to buy from together.
    expect(screen.getAllByTestId(/^room-(stop|buy)-/).map((x) => x.props.testID)).toEqual(["room-stop-b", "room-buy-s9", "room-stop-c", "room-stop-a"]);
    expect(screen.getByTestId("room-not-ready-c")).toBeOnTheScreen();
    expect(screen.queryByTestId("room-give-b-d2")).toBeNull();
    await fireEvent.press(screen.getByTestId("room-change-b"));
    await act(async () => { await fireEvent.press(screen.getByTestId("room-give-b-d2")); });
    expect(mockAssign).toHaveBeenCalledWith("b", "d2", ocToday());
    // Nobody has it, so the drivers are already there. One tap.
    expect(screen.getByTestId("room-give-c-d1")).toBeOnTheScreen();
  });
  it("brings a stop left from another day to today with its new driver", async () => {
    mockAnswers.ops_room = room({ stops: [stop("old", -900, { date: "2026-01-05", driver_id: null, driver: null })] });
    await render(<OpsRoom />);
    await act(async () => { await fireEvent.press(await screen.findByTestId("room-give-old-d1")); });
    expect(mockAssign).toHaveBeenCalledWith("old", "d1", ocToday());
  });
  it("sends money back on a store order once, with a reason, up to what's left", async () => {
    mockAnswers.ops_room = room({ reports: [report()] });
    await render(<OpsRoom />);
    await fireEvent.press(await screen.findByTestId("segment-reports"));
    await fireEvent.press(screen.getByTestId("room-refund-p1"));
    await fireEvent.press(screen.getByTestId("reason-missing"));
    await fireEvent.changeText(screen.getByTestId("refund-amount"), "27.55");
    await fireEvent.changeText(screen.getByTestId("refund-note"), "One mug missing");
    await fireEvent.press(screen.getByTestId("refund-review"));
    expect(screen.getByText("The most you can send is $27.54")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId("refund-amount"), "10");
    await fireEvent.press(screen.getByTestId("refund-review"));
    // The first answer gets lost. Trying again is the same refund.
    await act(async () => { await fireEvent.press(screen.getByTestId("refund-confirm-yes")); });
    expect(screen.queryByTestId("refund-done")).toBeNull();
    mockAnswers.refund_same_day_amount = 1000;
    await act(async () => { await fireEvent.press(screen.getByTestId("refund-confirm-yes")); });
    const sent = mockRpc.mock.calls.filter(([n]) => n === "refund_same_day_amount").map(([, a]) => a as { p_request: string });
    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual({ p_order: "s1", p_cents: 1000, p_reason: "missing", p_note: "One mug missing", p_request: sent[1]!.p_request });
    expect(await screen.findByTestId("refund-done")).toHaveTextContent(/\$10\.00 is going back/);
  });
  it("sends laundry money through the refund we already have, and leaves bag counts to their own form", async () => {
    mockAnswers.ops_room = room({ reports: [report({ id: "p2", order_id: "o1", shop_order_id: null, refundable_cents: 1300, refunds: [{ cents: 200, reason: "late", status: "succeeded", by: "Olive" }] }), report({ id: "p3", own_form: true })] });
    await render(<OpsRoom />);
    await fireEvent.press(await screen.findByTestId("segment-reports"));
    expect(screen.getByText("$2.00 back, It came late, Refunded, Olive")).toBeOnTheScreen();
    expect(screen.getByTestId("room-answer-p3")).toBeOnTheScreen();
    expect(screen.queryByTestId("room-refund-p3")).toBeNull();
    await fireEvent.press(screen.getByTestId("room-refund-p2"));
    await fireEvent.press(screen.getByTestId("reason-late"));
    await fireEvent.press(screen.getByTestId("refund-all"));
    await fireEvent.changeText(screen.getByTestId("refund-note"), "A day late");
    await fireEvent.press(screen.getByTestId("refund-review"));
    await act(async () => { await fireEvent.press(screen.getByTestId("refund-confirm-yes")); });
    expect(mockInvoke).toHaveBeenCalledWith("refund-order", { body: expect.objectContaining({ orderId: "o1", cents: 1300, reason: "late", note: "A day late" }) });
  });
  it("says so when it isn't on, or the server is older", async () => {
    mockAnswers.ops_room = { on: false };
    const a = await render(<OpsRoom />);
    expect(await screen.findByText("This isn't open yet")).toBeOnTheScreen();
    await a.unmount();
    delete mockAnswers.ops_room;
    await render(<OpsRoom />);
    expect(await screen.findByText("The server doesn't have this yet")).toBeOnTheScreen();
  });
});
