import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (mockAnswers[name] instanceof Error ? { data: null, error: { message: (mockAnswers[name] as Error).message, code: "P0001", hint: "said" }, status: 400 } : name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { message: "no" }, status: 404 }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a), storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "https://example.test/x.png" } }) }) } } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
jest.mock("@/admin/sameday/images", () => ({ pickImages: async () => [{ name: "r.jpg", uri: "file:///r.jpg" }], uploadReceipt: async () => ({ path: "receipts/r.jpg" }) }));
jest.mock("@/staff/lib/photos", () => ({ capturePhoto: async () => "file:///camera.jpg" }));

import SameDayQueue from "../app/(admin)/same-day/index";
import { readQueue } from "@/admin/sameday/data";
import { countdown, leftOut, readBoard, runsOf, variance } from "@/admin/sameday/runs";

const MIN = 60_000, NOW = Date.now(), at = (m: number) => new Date(NOW + m * MIN).toISOString();
const item = (over = {}) => ({ id: "i1", name: "Towel", detail: null, image_path: null, price_cents: 1000, qty: 1, confirmed: null, refunded: 0, line_cents: null, replaces: null, sku: "T1", url: null, offer: null, ...over });
const store = (items: unknown[], over = {}) => ({ id: "b1", chain_id: "target", name: "Target", logo_path: null, branch: "1 Test Way", state: "waiting", room_cents: 5000, cleared_cents: null, receipt_cents: null, pickup_number: null, pickup_name: null, ready_at: null, items, ...over });
const order = (id: string, stores: unknown[], over = {}) => ({ id, state: "placed", delivery: null, placed_at: at(-30), start_by: at(60), started_at: null, mine: false, deliver_on: "2026-12-28", with_laundry: false, customer: "Casey", phone: null, address: "1 Test St", note: null, gate_code: null, handoff: null, held_cents: 6000, paid_cents: 0, refunded_cents: 0, delivery_cents: 599, payment: "held", live_money: true, failure: null, driver: null, stores, ...over });
const board = (ids: string[], over = {}) => ({ on: true, now: at(0), orders: Object.fromEntries(ids.map((id) => [id, { deliver_by: at(300), buyer: null }])), asked: {}, found: [], ...over });
const runs = (orders: unknown[], b: unknown) => runsOf(readQueue({ orders })!.orders, readBoard(b, NOW)!);
beforeEach(() => { jest.clearAllMocks(); for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; });

describe("one branch at a time", () => {
  it("puts the same thing for two customers on one line, and never mixes branches, windows, or test money", () => {
    const two = [order("aaaaaa01", [store([item(), item({ id: "i2", sku: "M1", name: "Mug" })])]), order("aaaaaa02", [store([item({ id: "i3", qty: 2 })])])];
    const [run, ...rest] = runs(two, board(["aaaaaa01", "aaaaaa02"]));
    expect(rest).toEqual([]);
    expect(run!.shelf.map((s) => [s.name, s.qty, s.lines.length])).toEqual([["Mug", 1, 1], ["Towel", 3, 2]]);
    expect(run!.toStart).toEqual(["aaaaaa01", "aaaaaa02"]);
    expect(runs([two[0], order("aaaaaa02", [store([item()])], { live_money: false })], board(["aaaaaa01", "aaaaaa02"]))).toHaveLength(2);
    expect(runs([two[0], order("aaaaaa02", [store([item()], { id: "b2" })])], board(["aaaaaa01", "aaaaaa02"]))).toHaveLength(2);
    expect(runs(two, { ...board(["aaaaaa01"]), orders: { aaaaaa01: { deliver_by: at(300) }, aaaaaa02: { deliver_by: at(120) } } })).toHaveLength(2);
  });
  it("sorts by what runs out first, and by starting before anything else", () => {
    const list = [order("aaaaaa01", [store([item()])], { started_at: at(-5) }), order("aaaaaa02", [store([item()], { id: "b2" })], { start_by: at(12) }), order("aaaaaa03", [store([item()], { id: "b3" })], { start_by: at(80) })];
    const got = runs(list, board(["aaaaaa01", "aaaaaa02", "aaaaaa03"]));
    expect(got.map((r) => r.store.id)).toEqual(["b2", "b3", "b1"]);
    expect(got.map((r) => r.legs[0]!.what)).toEqual(["start", "start", "deliver"]);
  });
  it("leaves out what was skipped or swapped away, and puts the swap in", () => {
    const [run] = runs([order("aaaaaa01", [store([item({ offer: "approved" }), item({ id: "i9", name: "Green towel", sku: "G1", replaces: "i1" }), item({ id: "i3", name: "Lamp", sku: "L1", offer: "expired" })])])], board(["aaaaaa01"]));
    expect(run!.shelf.map((s) => s.name)).toEqual(["Green towel"]);
  });
  it("only has orders whose money the server says is held", () => {
    expect(runs([order("aaaaaa01", [store([item()])])], board([]))).toEqual([]);
    expect(runs([order("aaaaaa01", [store([item()], { state: "confirmed" })])], board(["aaaaaa01"]))).toEqual([]);
    expect(readBoard({ on: true, now: null, orders: {}, asked: {} })).toBeNull();
  });
  it("counts down on the server's clock, and stops at zero", () => {
    expect(countdown(NOW + 725_000, NOW)).toBe("12:05");
    expect(countdown(NOW - 5, NOW)).toBe("0:00");
    expect(readBoard({ ...board([]), now: at(5) }, NOW)?.skew).toBe(5 * MIN);
  });
  it("says exactly how a receipt is off", () => {
    expect(variance(2371, 2351, 2400)).toEqual({ ok: false, says: "The prices and tax come to $23.51. The receipt says $23.71. Find the $0.20." });
    expect(variance(2371, 2371, 2400)).toEqual({ ok: true, says: "It adds up. $0.29 less than the total you checked." });
    expect(variance(2371, 2371, 2371)?.says).toBe("It adds up, and matches the total you checked.");
    expect(variance(null, 2371, 2371)).toBeNull();
  });
  it("says which orders were left out, and why", () => {
    expect(leftOut({ done: 2, skipped: [] })).toBeNull();
    expect(leftOut({ done: 1, skipped: [{ code: "AB12CD", why: "Someone else is already on this one." }] })).toBe("AB12CD: Someone else is already on this one.");
  });
});

describe("on the screen", () => {
  it("stays the way it was while it's off", async () => {
    mockAnswers.same_day_queue = { waiting_for_payment: 0, orders: [order("aaaaaa01", [store([item()])])] }; mockAnswers.buying_board = { on: false };
    await render(<SameDayQueue />);
    expect(await screen.findByTestId("same-day-aaaaaa01")).toBeOnTheScreen();
    expect(screen.queryByTestId("ops-tab-runs")).toBeNull();
  });
  it("starts a whole run, marks the shelf, and asks everyone at once", async () => {
    const started = { started_at: at(-1) }, two = (over = {}) => [order("aaaaaa01", [store([item()])], over), order("aaaaaa02", [store([item({ id: "i3" })])], over)];
    mockAnswers.same_day_queue = { orders: two() }; mockAnswers.buying_board = board(["aaaaaa01", "aaaaaa02"]); mockAnswers.start_run = { started: 1, skipped: [{ code: "AAAAAA", why: "Someone else is already on this one." }] }; mockAnswers.mark_found = null;
    await render(<SameDayQueue />);
    mockAnswers.same_day_queue = { orders: two(started) };
    await act(async () => { await fireEvent.press(await screen.findByTestId("run-start-b1")); });
    expect(mockRpc).toHaveBeenCalledWith("start_run", { p_orders: ["aaaaaa01", "aaaaaa02"] });
    expect(screen.getByTestId("run-problem")).toHaveTextContent("AAAAAA: Someone else is already on this one.");
    expect(screen.getByTestId("shelf-out-T1")).toHaveTextContent("It's out. Ask all 2");
    await act(async () => { await fireEvent.press(screen.getByTestId("shelf-found-T1")); });
    expect(mockRpc).toHaveBeenCalledWith("mark_found", { p_items: ["i1", "i3"], p_found: true });
  });
  it("shows the time left on a question, and says to leave it out when it's over", async () => {
    const asked = (m: number) => board(["aaaaaa01"], { asked: { i1: { name: "Green towel", answer_by: at(m) } } });
    mockAnswers.same_day_queue = { orders: [order("aaaaaa01", [store([item({ offer: "asked" })])], { started_at: at(-1) })] }; mockAnswers.buying_board = asked(10);
    const { unmount } = await render(<SameDayQueue />);
    expect(await screen.findByTestId("shelf-asked-T1")).toHaveTextContent(/Asked\. (9:5\d|10:00) left to answer/);
    expect(screen.getByTestId("ops-waiting")).toBeOnTheScreen();
    await unmount();
    mockAnswers.buying_board = asked(-1);
    await render(<SameDayQueue />);
    expect(await screen.findByTestId("shelf-asked-T1")).toHaveTextContent(/No answer\. Leave it out\./);
  });
  it("won't charge a card until the paper adds up and there's a picture of it", async () => {
    mockAnswers.same_day_queue = { orders: [order("aaaaaa01", [store([item()], { cleared_cents: 1078 })], { started_at: at(-1) })] }; mockAnswers.buying_board = board(["aaaaaa01"]); mockAnswers.ops_log_receipt = "confirmed";
    await render(<SameDayQueue />);
    await fireEvent.changeText(await screen.findByTestId("ops-tax"), "0.78");
    await fireEvent.changeText(screen.getByTestId("ops-number"), "11-87");
    await fireEvent.changeText(screen.getByTestId("ops-paper"), "18.78");
    await fireEvent.press(screen.getByTestId("ops-log"));
    expect(screen.getByTestId("ops-buy-error")).toHaveTextContent(/Add a picture/);
    await act(async () => { await fireEvent.press(screen.getByTestId("ops-camera")); });
    await fireEvent.press(screen.getByTestId("ops-log"));
    expect(screen.getByTestId("ops-variance")).toHaveTextContent(/Find the \$8\.00/);
    expect(mockRpc).not.toHaveBeenCalledWith("ops_log_receipt", expect.anything());
    await fireEvent.changeText(screen.getByTestId("ops-paper"), "10.78");
    await act(async () => { await fireEvent.press(screen.getByTestId("ops-log")); });
    expect(mockRpc).toHaveBeenCalledWith("ops_log_receipt", expect.objectContaining({ p_total_cents: 1078, p_tax_cents: 78, p_receipt_path: "receipts/r.jpg" }));
  });
});
