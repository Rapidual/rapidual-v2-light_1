import { fireEvent, render } from "@testing-library/react-native";
import { ago, fetchMetrics, LATE, readBoard, seconds, share, STATE } from "@/lib/adminNumbers";

jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual("react");
  return { useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }), useFocusEffect: (f: () => void) => useEffect(() => f(), [f]) };
});
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }) };
});
const mockAnswers: Record<string, unknown> = {};
const mockCalls: [string, unknown][] = [];
let mockError: { message: string; code: string } | null = null;
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: async (n: string, a: unknown) => { mockCalls.push([n, a]); return mockError && n.startsWith("set_") ? { data: null, error: mockError } : { data: mockAnswers[n] ?? null, error: null }; } } }));
const mockCancel = jest.fn();
jest.mock("@/lib/payments", () => ({ cancelPickup: (...a: unknown[]) => mockCancel(...a) }));

import Numbers from "../app/(admin)/numbers";
import OnDemand from "../app/(admin)/on-demand";

const METRICS = {
  from: "2026-11-25", pickups: 41, orders_counted: 40, bags: 96, charged_cents: 58900, tips_cents: 4200, owed_cents: 1300, counts_changed: 4, returns: 25, returns_kept: 24,
  customers: 31, new_customers: 12, repeat_customers: 19, ratings: 0, rating: null, on_demand: { requests: 0 },
};
const JOB = { id: "j1", state: "en_route", order_id: "o1", bags: 2, city: "Newport Beach", customer: "Nora", driver: "Alex", minutes: 12, late: "driver_quiet", can_cancel: true };
const BOARD = { enabled: false, driver_offers: "test", customers: [{ id: "c1", name: "Nora New" }], drivers: [], online: 1, jobs: [JOB] };

beforeEach(() => { mockAnswers.business_metrics = METRICS; mockAnswers.on_demand_board = BOARD; mockCalls.length = 0; mockError = null; mockCancel.mockReset().mockResolvedValue({ ok: true, feeCents: 0 }); });

describe("Numbers", () => {
  it("shows a percent with the count behind it, and a dash where there's nothing to divide", async () => {
    const view = await render(<Numbers />);
    expect(await view.findByText("96%")).toBeTruthy();
    expect(view.getByText("24 of 25 returns")).toBeTruthy();
    expect(view.getByText("$589.00")).toBeTruthy();
    expect(view.getByLabelText("Average rating, no data yet. From 0 ratings")).toBeTruthy();
    expect(view.queryByText("Pick up now")).toBeNull();
    expect([share(0, 0), share(null, 5), share(1, 3), seconds(null), seconds(42), seconds(150)]).toEqual(["–", "–", "33%", "–", "42 sec", "2.5 min"]);
  });
  it("asks again for another range", async () => {
    const view = await render(<Numbers />);
    await fireEvent.press(view.getByTestId("range-7"));
    expect(mockCalls.slice(-3).map((c) => c[0])).toEqual(["business_metrics", "refunded_cents", "owed_to_drivers_cents"]);
    expect(mockCalls.at(-3)).toEqual(["business_metrics", { p_days: 7 }]);
  });
  it("never turns a missing number into zero", async () => {
    mockAnswers.business_metrics = { from: "2026-11-25" };
    expect((await fetchMetrics(30))!.all("charged_cents")).toBeNull();
    expect((await fetchMetrics(30))!.all("refunded_cents")).toBeNull();
    mockAnswers.refunded_cents = 500;
    expect((await fetchMetrics(30))!.all("refunded_cents")).toBe(500);
    mockAnswers.business_metrics = null;
    expect(await fetchMetrics(30)).toBeNull();
  });
});

describe("the live board", () => {
  it("has words for every state and every problem", () => {
    for (const s of ["requested", "offering", "no_driver", "accepted", "en_route", "arrived", "picked_up", "at_washhq", "counted", "ready", "out_for_delivery"]) expect(STATE[s]).toBeTruthy();
    for (const l of ["no_match", "driver_quiet", "stuck_at_door", "not_at_washhq", "no_return_driver", "hold_ending"]) expect(LATE[l]).toBeTruthy();
    expect([ago(0), ago(12), ago(130), ago(1500), ago(3000)]).toEqual(["just now", "12 min", "2 hr", "1 day", "2 days"]);
    expect(readBoard({})).toBeNull();
  });
  it("puts the problem first, and cancels for free only after asking", async () => {
    const view = await render(<OnDemand />);
    expect(await view.findByText("The driver's phone has gone quiet")).toBeTruthy();
    expect(view.getByText("On the way · 12 min")).toBeTruthy();
    await fireEvent.press(view.getByTestId("job-cancel-j1"));
    expect(mockCancel).not.toHaveBeenCalled();
    await fireEvent.press(await view.findByTestId("board-sheet-yes"));
    expect(mockCancel).toHaveBeenCalledWith("j1", 0);
  });
  it("asks before opening to everyone, and keeps the driver switch as it was", async () => {
    const view = await render(<OnDemand />);
    await fireEvent.press(await view.findByTestId("switch-enabled"));
    expect(mockCalls.some(([n]) => n === "set_on_demand")).toBe(false);
    await fireEvent.press(await view.findByTestId("board-sheet-yes"));
    expect(mockCalls).toContainEqual(["set_on_demand", { p_enabled: true, p_test_drivers: true }]);
  });
  it("warns that nobody would come when no driver gets offers", async () => {
    mockAnswers.on_demand_board = { ...BOARD, driver_offers: "off" };
    const view = await render(<OnDemand />);
    await fireEvent.press(await view.findByTestId("switch-enabled"));
    expect(await view.findByText(/No driver is getting offers yet/)).toBeTruthy();
  });
  it("shows the server's reason when a tester can't be added", async () => {
    mockError = { message: "Nora New isn't an approved driver yet", code: "P0001" };
    const view = await render(<OnDemand />);
    await fireEvent.changeText(await view.findByTestId("tester-email-driver"), "nora@example.com");
    await fireEvent.press(view.getByTestId("tester-add-driver"));
    expect(await view.findByText("Nora New isn't an approved driver yet.")).toBeTruthy();
  });
});
