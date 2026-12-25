import { AppState } from "react-native";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { addDays, pacificDate } from "@rapidual/shared";

const mockPush = jest.fn();
const mockNavigate = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: mockNavigate, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]),
}));
const mockRpc = jest.fn();
const mockInvoke = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a), functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));

import Live from "../app/(admin)/live";
import Replay from "../app/(admin)/replay";
import LaundryOrders from "../app/(admin)/laundry-orders";
import LaundryOrder from "../app/(admin)/laundry-order/[id]";
import { ActiveDrivers } from "@/admin/ActiveDrivers";
import { DailyNumbers } from "@/admin/DailyNumbers";
import { initials, pathOf, tracksOf } from "@/admin/BoardMap";
import { readBoard, readReplay, stopsPerHour } from "@/admin/data";
import { cents, most, payment } from "@/admin/orderWords";

const answers: Record<string, unknown> = {};
beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  for (const k of Object.keys(answers)) delete answers[k];
  mockRpc.mockImplementation(async (name: string) => (name in answers ? { data: answers[name], error: null } : { data: null, error: { message: "Network request failed" } }));
});
const calls = (name: string) => mockRpc.mock.calls.filter((c) => c[0] === name);

const stop = (n: number, over = {}) => ({ id: `s${n}`, kind: "laundry_pickup", status: "pending", name: `Person ${n}`, address: `${n} Main St`, lat: 33.6 + n / 100, lng: -117.9, eta_min: null, done_at: null, on_time: null, ...over });
const driver = (over = {}) => ({
  id: "d1", name: "Dana Driver", phone: "9495550142", online: true, since: "2026-12-28T16:00:00Z", minutes: 120, at: { lat: 33.6, lng: -117.9, seen_at: "2026-12-28T18:00:00Z" }, planned_meters: 32186.88,
  done: 2, problems: 0, timed: 2, on_time: 1, stops: [stop(1, { status: "completed", done_at: "2026-12-28T17:00:00Z", on_time: true }), stop(2, { status: "completed", done_at: "2026-12-28T20:00:00Z", on_time: false }), stop(3, { eta_min: 640 })], ...over,
});
const board = (drivers: unknown[], unassigned = 0) => ({ date: "2026-12-28", washhq: { lat: 1, lng: 1, placeholder: true }, unassigned, drivers });

describe("today on a map", () => {
  it("adds up every route, and opens one", async () => {
    answers.admin_live_board = board([driver(), driver({ id: "d2", name: "Sam Lee", online: false, at: null, since: null, minutes: 0, planned_meters: null, done: 0, timed: 0, on_time: 0, stops: [stop(4)] })], 3);
    await render(<Live />);
    expect(await screen.findByTestId("live-done")).toHaveTextContent(/2 of 4/);
    expect(screen.getByTestId("live-ontime")).toHaveTextContent(/50%.*1 of 2 promised/);
    expect(screen.getByTestId("live-rate")).toHaveTextContent(/1\.0/);
    expect(screen.getByText("3 stops need a driver")).toBeOnTheScreen();
    expect(screen.getByLabelText("Planned miles, 20.0")).toBeOnTheScreen();
    expect(screen.getByTestId("live-placeholder")).toBeOnTheScreen();
    expect(within(screen.getByTestId("live-driver-d2")).getByLabelText("Planned miles, no data yet")).toBeOnTheScreen();
    expect(within(screen.getByTestId("live-driver-d2")).getByLabelText("An hour, no data yet")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("live-open-d1"));
    expect(screen.getByLabelText("Laundry pickup, Person 2, Done, 12:00 PM, late")).toBeOnTheScreen();
    expect(screen.getByLabelText("Laundry pickup, Person 3, Not started, About 10:40 AM")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("live-assign"));
    expect(mockNavigate).toHaveBeenCalledWith("/dispatch");
  });
  it("keeps the last board when a refresh fails, and says so", async () => {
    jest.useFakeTimers();
    try {
      Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
      answers.admin_live_board = board([driver()]);
      await render(<Live />);
      await act(async () => { await Promise.resolve(); });
      delete answers.admin_live_board;
      await act(async () => { jest.advanceTimersByTime(20_500); await Promise.resolve(); });
      expect(screen.getByTestId("live-driver-d1")).toBeOnTheScreen();
      expect(screen.getByTestId("live-updated")).toHaveTextContent(/Couldn't refresh/);
    } finally { jest.useRealTimers(); }
  });
  it("says when nobody is out, and when it can't load", async () => {
    answers.admin_live_board = board([]);
    const { unmount } = await render(<Live />);
    expect(await screen.findByTestId("live-empty")).toBeOnTheScreen();
    await unmount();
    delete answers.admin_live_board;
    await render(<Live />);
    expect(await screen.findByTestId("live-error")).toBeOnTheScreen();
  });
  it("draws the road ahead, not behind", () => {
    const [t] = tracksOf(readBoard(board([driver()]))!.drivers, "someone-else");
    expect(pathOf(t!)).toHaveLength(2);
    expect(t).toMatchObject({ initials: "DD", faded: true });
    expect(t!.stops.map((s) => s.open)).toEqual([false, false, true]);
    expect([initials("Cher"), initials("  "), initials("Mary Jo Quinn")]).toEqual(["C", "?", "MJ"]);
  });
  it("won't call ten minutes an hourly rate", () => {
    expect(stopsPerHour({ done: 1, minutes: 10 })).toBeNull();
    expect(stopsPerHour({ done: 3, minutes: 90 })).toBe(2);
  });
});

describe("replaying a day", () => {
  const report = (over = {}) => ({ miles: 20, stops: 6, hours: 3, stopsPerHour: 2, onTimePct: 50, untimedStops: 2, ...over });
  const day = (over = {}) => ({ contract: "routing.v1", serviceDate: "2026-12-23", source: "hosted", fixture: false, milesSaved: 6.5, optimized: report({ miles: 13.5, onTimePct: 100, hours: 2 }), naive: report(), ...over });
  it("sets the two orders side by side", async () => {
    mockInvoke.mockResolvedValue({ data: day(), error: null });
    await render(<Replay />);
    expect(await screen.findByTestId("replay-saved")).toHaveTextContent("6.5 fewer miles");
    expect(screen.getByLabelText("Miles. Dispatched 20.0. Optimized 13.5.")).toBeOnTheScreen();
    expect(screen.getByLabelText("On time. Dispatched 50%. Optimized 100%.")).toBeOnTheScreen();
    expect(screen.getByText(/2 stops had no promised time/)).toBeOnTheScreen();
    expect(mockInvoke).toHaveBeenCalledWith("replay-route-day", { body: { service_date: addDays(pacificDate(), -1) } });
    await fireEvent.press(screen.getByTestId("replay-earlier"));
    await waitFor(() => expect(mockInvoke).toHaveBeenLastCalledWith("replay-route-day", { body: { service_date: addDays(pacificDate(), -2) } }));
  });
  it("never shows the engine's practice day as a real one", () => {
    expect(readReplay(day({ fixture: true }))).toEqual({ status: "empty" });
    expect(readReplay(day({ source: "fixture" }))).toEqual({ status: "empty" });
    expect(readReplay(day({ optimized: report({ stops: 0 }) }))).toEqual({ status: "empty" });
    expect(readReplay({})).toEqual({ status: "error" });
    expect(readReplay(day({ optimized: report({ onTimePct: null }) }))).toMatchObject({ replay: { optimized: { onTimePct: null } } });
  });
  it("says when the engine isn't there yet", async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", context: { status: 404 } } });
    await render(<Replay />);
    expect(await screen.findByTestId("replay-missing")).toBeOnTheScreen();
  });
});

const ID = "aaaaaaaa-0000-4000-8000-00000000abcd";
const listed = (over = {}) => ({ id: ID, customer: "Casey Quimby", phone: "9495550142", city: "Irvine", stage: "washing", scheduled_for: "2026-12-28T17:00:00Z", created_at: "2026-12-26T17:00:00Z", bags: 2, counted: true, amount_cents: 1300, paid: false, payment_status: "payment_needed", refunded_cents: 0, open_reports: 1, driver: null, ...over });

describe("finding an order", () => {
  it("lists open ones, then searches everything", async () => {
    answers.admin_orders = [listed()];
    await render(<LaundryOrders />);
    expect(await screen.findByLabelText(/Casey Quimby, order #ABCD, Washing · Pickup .* · Irvine, \$13\.00, Not paid, reported a problem/)).toBeOnTheScreen();
    expect(calls("admin_orders")[0]?.[1]).toMatchObject({ p_show: "open", p_search: null });
    await fireEvent.press(screen.getByTestId("segment-unpaid"));
    await waitFor(() => expect(calls("admin_orders").at(-1)?.[1]).toMatchObject({ p_show: "unpaid" }));
    answers.admin_orders = [];
    await fireEvent.changeText(screen.getByTestId("orders-search"), "zed");
    expect(await screen.findByText("No match")).toBeOnTheScreen();
    expect(calls("admin_orders").at(-1)?.[1]).toMatchObject({ p_show: "all", p_search: "zed" });
    await fireEvent.press(screen.getByText("Clear"));
    await waitFor(() => expect(calls("admin_orders").at(-1)?.[1]).toMatchObject({ p_show: "unpaid", p_search: null }));
  });
  it("opens one", async () => {
    answers.admin_orders = [listed()];
    await render(<LaundryOrders />);
    await fireEvent.press(await screen.findByTestId(`order-${ID}`));
    expect(mockPush).toHaveBeenCalledWith(`/laundry-order/${ID}`);
  });
  it("says where the money is", () => {
    const o = { counted: true, amountCents: 700, paid: false, paymentStatus: "payment_needed" };
    expect(payment(o)).toEqual({ text: "Not paid", bad: true });
    expect(payment({ ...o, paid: true })).toEqual({ text: "Paid", bad: false });
    expect(payment({ ...o, counted: false })).toEqual({ text: "Not counted yet", bad: false });
    expect(payment({ ...o, counted: false, paymentStatus: "canceled" })).toEqual({ text: "Canceled", bad: false });
    expect(payment({ ...o, paymentStatus: "processing" }).bad).toBe(false);
  });
});

describe("sending money back", () => {
  const order = (over = {}) => ({
    id: ID, customer: "Casey Quimby", phone: "9495550142", address: "1 Main St, Irvine", stage: "delivered", created_at: "2026-12-26T17:00:00Z", scheduled_for: null, bags_booked: 2, bags: 3, counted_at: "2026-12-28T20:00:00Z", preferences: { notes: "Buzz 12" }, on_demand: false,
    amount_cents: 15000, paid: true, payment_status: "paid", payment_failed_at: null, promo_code: null, tip_cents: 500, tip_status: "charged", refundable_cents: 15000, stops: [], bag_list: [], reports: [], refunds: [], ...over,
  });
  const fill = async (reason: string, amount: string, note = "Shirt torn") => {
    await fireEvent.press(await screen.findByTestId("refund-start"));
    await fireEvent.press(screen.getByTestId(`reason-${reason}`));
    await fireEvent.changeText(screen.getByTestId("refund-amount"), amount);
    await fireEvent.changeText(screen.getByTestId("refund-note"), note);
    await fireEvent.press(screen.getByTestId("refund-review"));
  };
  beforeEach(() => { mockParams = { id: ID }; answers.admin_order = order(); });

  it("reads money the way people type it", () => {
    expect(["12.50", "$1,200", " 7 ", "0.5", "", "1.234", "-5", "abc"].map(cents)).toEqual([1250, 120000, 700, 50, null, null, null, null]);
  });
  it("stops damage at $100 an order, counting what already went", () => {
    const refund = { requestId: "r", reason: "damage", note: null, cents: 4000, status: "succeeded" as const, failure: null, by: null, at: "" };
    expect(most({ refundableCents: 15000, refunds: [] }, "damage")).toBe(10000);
    expect(most({ refundableCents: 15000, refunds: [refund] }, "damage")).toBe(6000);
    expect(most({ refundableCents: 15000, refunds: [{ ...refund, status: "failed" }] }, "damage")).toBe(10000);
    expect(most({ refundableCents: 15000, refunds: [refund] }, "quality")).toBe(15000);
  });
  it("won't send too much, or without a reason", async () => {
    await render(<LaundryOrder />);
    await fill("damage", "100.01");
    expect(screen.getByText("The most you can send is $100.00")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByTestId("refund-amount"), "50");
    await fireEvent.changeText(screen.getByTestId("refund-note"), " ");
    await fireEvent.press(screen.getByTestId("refund-review"));
    expect(screen.getByText("Say what happened")).toBeOnTheScreen();
    expect(screen.queryByTestId("refund-confirm-yes")).toBeNull();
    expect(mockInvoke).not.toHaveBeenCalled();
  });
  it("asks first, and a lost answer sends the same refund again", async () => {
    await render(<LaundryOrder />);
    await fill("quality", "20");
    mockInvoke.mockResolvedValueOnce({ data: null, error: { context: { json: async () => ({ ok: false, message: "Stripe didn't answer. Try again. It can't be sent twice." }) } } });
    await fireEvent.press(screen.getByTestId("refund-confirm-yes"));
    expect(await screen.findByTestId("refund-confirm-error")).toHaveTextContent(/can't be sent twice/);
    mockInvoke.mockResolvedValueOnce({ data: { ok: true }, error: null });
    await fireEvent.press(screen.getByTestId("refund-confirm-yes"));
    expect(await screen.findByTestId("refund-done")).toHaveTextContent(/\$20\.00 is going back/);
    const [first, second] = mockInvoke.mock.calls.map((c) => c[1].body);
    expect(first).toMatchObject({ orderId: ID, cents: 2000, reason: "quality", note: "Shirt torn" });
    expect(second.requestId).toBe(first.requestId);
    expect(calls("admin_order").length).toBeGreaterThan(1);
  });
  it("a different amount is a different refund", async () => {
    await render(<LaundryOrder />);
    await fill("quality", "20");
    mockInvoke.mockResolvedValue({ data: { ok: false, message: "No" }, error: null });
    await fireEvent.press(screen.getByTestId("refund-confirm-yes"));
    await screen.findByTestId("refund-confirm-error");
    await fireEvent.press(screen.getByTestId("refund-confirm-no"));
    await fireEvent.changeText(screen.getByTestId("refund-amount"), "30");
    await fireEvent.press(screen.getByTestId("refund-review"));
    await fireEvent.press(screen.getByTestId("refund-confirm-yes"));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(mockInvoke.mock.calls[1][1].body.requestId).not.toBe(mockInvoke.mock.calls[0][1].body.requestId);
  });
  it("shows one that didn't go through, and tries that one again", async () => {
    answers.admin_order = order({ refunds: [{ request_id: "r1", reason: "late", note: "A day late", cents: 700, status: "failed", failure: "Card closed", by: "Ada", at: "2026-12-29T17:00:00Z" }] });
    await render(<LaundryOrder />);
    expect(await screen.findByTestId("order-refund")).toHaveTextContent(/Didn't go through · Card closed · Ada/);
    expect(screen.queryByLabelText("Refunded, −$7.00")).toBeNull();
    mockInvoke.mockResolvedValue({ data: { ok: true }, error: null });
    await fireEvent.press(screen.getByTestId("refund-again"));
    await waitFor(() => expect(mockInvoke.mock.calls[0][1].body).toMatchObject({ requestId: "r1", cents: 700 }));
  });
  it("has nothing to send on an unpaid order", async () => {
    answers.admin_order = order({ paid: false, payment_status: "payment_needed", refundable_cents: 0 });
    await render(<LaundryOrder />);
    expect(await screen.findByTestId("order-payment")).toHaveTextContent("Not paid");
    expect(screen.queryByTestId("refund-start")).toBeNull();
  });
});

describe("drivers", () => {
  const d = (over = {}) => ({ id: "d1", name: "Dana Driver", phone: "9495550142", vehicle: "Blue Honda Fit", plate: "8ABC123", online_since: null, paused_at: null, paused_note: null, license_expires: addDays(pacificDate(), 10), insurance_expires: addDays(pacificDate(), 200), open_today: 2, done_today: 1, done_week: 9, rating: null, ratings: 0, ...over });
  it("pauses with a reason, after saying what happens", async () => {
    answers.admin_drivers = [d()];
    answers.pause_driver = 2;
    await render(<ActiveDrivers />);
    expect(await screen.findByText(/License runs out/)).toHaveProp("className", expect.stringContaining("text-danger"));
    expect(screen.getByLabelText("Rating, no data yet")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("pause-d1"));
    await fireEvent.press(screen.getByTestId("pause-review"));
    expect(screen.queryByTestId("pause-confirm-yes")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("pause-note"), "Late twice");
    await fireEvent.press(screen.getByTestId("pause-review"));
    expect(screen.getByText(/2 open stops go back to Assign/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("pause-confirm-yes"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("pause_driver", { p_driver: "d1", p_note: "Late twice" }));
  });
  it("shows why it can't, in the sheet", async () => {
    answers.admin_drivers = [d()];
    await render(<ActiveDrivers />);
    await fireEvent.press(await screen.findByTestId("pause-d1"));
    await fireEvent.changeText(screen.getByTestId("pause-note"), "Late twice");
    await fireEvent.press(screen.getByTestId("pause-review"));
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "They have someone's bags in the car. Get those dropped off first, then pause them." } });
    await fireEvent.press(screen.getByTestId("pause-confirm-yes"));
    expect(await screen.findByTestId("pause-confirm-error")).toHaveTextContent(/bags in the car/);
  });
  it("lets someone back", async () => {
    answers.admin_drivers = [d({ paused_at: "2026-12-28T17:00:00Z", paused_note: "Late twice" })];
    answers.resume_driver = null;
    await render(<ActiveDrivers />);
    expect(await screen.findByTestId("driver-paused-note")).toHaveTextContent("Late twice");
    await fireEvent.press(screen.getByTestId("resume-d1"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("resume_driver", { p_driver: "d1" }));
  });
});

describe("each day", () => {
  const row = (day: string, over = {}) => ({ day, booked: 3, new_customers: 1, pickups: 2, returns: 1, store_drops: 1, problems: 0, bags: 5, charged_cents: "2500", refunded_cents: 0, timed: 0, on_time: 0, shift_minutes: 120, reports: 0, ...over });
  it("shows today, then two weeks of any one number", async () => {
    const today = pacificDate(), before = addDays(today, -1);
    answers.admin_daily = [row(today), row(before, { timed: 4, on_time: 3 })];
    await render(<DailyNumbers />);
    expect(within(await screen.findByTestId("daily-today")).getByLabelText("Stops an hour, 2.0")).toBeOnTheScreen();
    expect(within(screen.getByTestId("daily-today")).getByLabelText("On time, no data yet")).toBeOnTheScreen();
    expect(screen.getByTestId(`daily-${today}`)).toHaveTextContent(/4$/);
    await fireEvent.press(screen.getByTestId("segment-charged"));
    expect(screen.getByTestId(`daily-${today}`)).toHaveTextContent(/\$25\.00$/);
    await fireEvent.press(screen.getByTestId("segment-ontime"));
    expect(screen.getByTestId(`daily-${before}`)).toHaveTextContent(/75%$/);
    expect(screen.getByLabelText(/On time nothing to measure/)).toBeOnTheScreen();
  });
});
