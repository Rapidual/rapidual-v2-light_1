import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { message: "no" }, status: 404 }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a) } }));
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useLocalSearchParams: () => mockParams, useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
const VISA = { id: "pm_1", brand: "Visa", last4: "4242", exp: "12/34", isDefault: true };
const mockCards = { list: [VISA] };
jest.mock("@/lib/savedCards", () => ({ listSavedCards: async () => ({ ok: true, cards: mockCards.list }) }));
jest.mock("@/lib/addresses", () => ({ fetchAddresses: async () => [{ id: "a1", label: "Home", line1: "1 Demand St" }] }));
jest.mock("@/components/booking/model", () => ({ ...jest.requireActual("@/components/booking/model"), canBookAddress: () => true }));
const slot = (d: string, label: string, hour: string) => ({ serviceDate: d, windowLabel: label, startsAt: `${d}T${hour}:00:00Z`, endsAt: `${d}T20:00:00Z`, routeId: "r", routeName: "R", scheduleSource: "route", returnDate: null, returnClosed: null });
jest.mock("@/lib/pickupDays", () => ({ fetchPickupSlots: async () => [slot("2027-01-07", "8–11 AM", "16"), slot("2027-01-07", "2–6 PM", "22"), slot("2027-01-14", "8–11 AM", "16"), slot("2027-01-14", "2–6 PM", "22"), slot("2027-01-15", "8–11 AM", "16")] }));

import Neighbors from "../app/(admin)/neighbors";
import Refer from "../app/refer";
import { AutopilotScreen } from "@/autopilot/Autopilot";
import { fetchAutopilot, readAutopilot, useAutopilotOn } from "@/autopilot/data";

const plan = { address_id: "a1", address: "1 Demand St", weekday: 4, time: "8–11 AM", bags: 2, card: "pm_1", paused_until: null };
const next = (day: string, state: string, problem: string | null = null) => ({ day, starts_at: `${day}T16:00:00Z`, label: "8–11 AM", state, problem });
beforeEach(() => { jest.clearAllMocks(); mockParams = {}; mockCards.list = [VISA]; for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; });

describe("weekly pickups", () => {
  it("says the day, the price, the card, and how to stop, before anyone agrees", async () => {
    mockAnswers.my_autopilot = { on: true, plan: null, next: [] };
    mockAnswers.save_autopilot = null;
    await render(<AutopilotScreen />);
    // Each day and time once, though the server sent two weeks of them. The one Friday isn't weekly.
    expect(await screen.findByTestId("autopilot-when-1")).toBeOnTheScreen();
    expect(screen.queryByTestId("autopilot-when-2")).toBeNull();
    await fireEvent.press(screen.getByTestId("autopilot-start"));
    expect(mockRpc).not.toHaveBeenCalledWith("save_autopilot", expect.anything());
    await fireEvent.press(screen.getByTestId("autopilot-when-0"));
    const terms = "It repeats. We pick up 2 bags every Thursday, 8–11 AM, until you stop. It doesn't end by itself. $13.00 each week. That's 2 bags at today's price. We charge Visa ending 4242 after we count your bags, so more or fewer bags change it. If our price goes up, we tell you at least 7 days before. Stop any time. Open Account, Weekly pickups, and tap Stop. Or call (714) 321-1421. You can skip or pause one there too, until your driver has it. We remind you. Two days before each pickup, and the day before.";
    // Picking a day isn't agreeing. The box is its own yes, and changing the bags takes it back.
    await fireEvent.press(screen.getByTestId("autopilot-start"));
    expect(mockRpc).not.toHaveBeenCalledWith("save_autopilot", expect.anything());
    await fireEvent.press(screen.getByTestId("autopilot-agree"));
    expect(screen.getByTestId("autopilot-agree").props.accessibilityState.checked).toBe(true);
    await fireEvent.press(screen.getByTestId("autopilot-when-1"));
    expect(screen.getByTestId("autopilot-agree").props.accessibilityState.checked).toBe(false);
    await fireEvent.press(screen.getByTestId("autopilot-when-0"));
    await fireEvent.press(screen.getByTestId("autopilot-agree"));
    mockAnswers.my_autopilot = { on: true, plan: { ...plan, agreed_to: terms, agreed_at: "2027-01-05T18:00:00Z" }, next: [next("2027-01-07", "planned")] };
    await act(async () => { await fireEvent.press(screen.getByTestId("autopilot-start")); });
    // What's kept is exactly what they read, and it stays on the screen.
    expect(mockRpc).toHaveBeenCalledWith("save_autopilot", { p_address: "a1", p_starts_at: "2027-01-07T16:00:00Z", p_bags: 2, p_card: "pm_1", p_agreed_to: terms, p_consent: true });
    expect(await screen.findByTestId("autopilot-confirmed")).toBeOnTheScreen();
    expect(screen.getByText(terms)).toBeOnTheScreen();
  });
  it("stops in one tap, and says what still comes", async () => {
    mockAnswers.my_autopilot = { on: true, plan: { ...plan, price_next: 1400, price_from: "2027-01-15" }, next: [next("2027-01-07", "booked")] };
    await render(<AutopilotScreen />);
    expect(await screen.findByTestId("autopilot-rise")).toHaveTextContent(/2 bags will be \$14\.00/);
    await act(async () => { await fireEvent.press(screen.getByTestId("autopilot-stop")); });
    // It never says it's off when it isn't.
    expect(screen.queryByTestId("autopilot-stopped")).toBeNull();
    expect(screen.getByTestId("autopilot-problem")).toHaveTextContent(/call us/);
    mockAnswers.stop_autopilot = { stopped: true, still: "2027-01-07" };
    mockAnswers.my_autopilot = { on: true, plan: null, next: [] };
    await act(async () => { await fireEvent.press(screen.getByTestId("autopilot-stop")); });
    expect(await screen.findByTestId("autopilot-stopped")).toHaveTextContent(/that one still comes/);
  });
  it("needs a card first", async () => {
    mockCards.list = [];
    mockAnswers.my_autopilot = { on: true, plan: null, next: [] };
    await render(<AutopilotScreen />);
    expect(await screen.findByTestId("autopilot-needs-card")).toBeOnTheScreen();
  });
  it("skips in one tap, and says why one couldn't be booked", async () => {
    mockAnswers.my_autopilot = { on: true, plan, next: [next("2027-01-07", "booked"), next("2027-01-14", "failed", "Your last laundry still needs to be paid for.")] };
    mockAnswers.skip_autopilot = null;
    await render(<AutopilotScreen />);
    expect(await screen.findByText("Every Thursday, 8–11 AM")).toBeOnTheScreen();
    expect(screen.getByText("Your last laundry still needs to be paid for.")).toBeOnTheScreen();
    await act(async () => { await fireEvent.press(screen.getByTestId("autopilot-skip-2027-01-07")); });
    expect(mockRpc).toHaveBeenCalledWith("skip_autopilot", { p_day: "2027-01-07", p_skip: true });
  });
  it("says so when the card for it is gone", async () => {
    mockCards.list = [{ ...VISA, id: "pm_2" }];
    mockAnswers.my_autopilot = { on: true, plan, next: [] };
    await render(<AutopilotScreen />);
    expect(await screen.findByTestId("autopilot-no-card")).toBeOnTheScreen();
  });
  it("is off on a server without it, and half a plan isn't one", async () => {
    useAutopilotOn.setState({ on: true });
    await fetchAutopilot();
    expect(useAutopilotOn.getState().on).toBe(false);
    expect(readAutopilot({ on: true, plan: { ...plan, card: null }, next: [] })).toBeNull();
  });
});

describe("neighbors", () => {
  it("fills in the code a link brought, and still lets them decide", async () => {
    mockParams = { code: "abc234" };
    mockAnswers.my_referral = { code: "XYZ234", friend_cents: 500, credit_cents: 700, joined: 0, earned_cents: 0, can_use_code: true, credits: [] };
    await render(<Refer />);
    expect((await screen.findByTestId("refer-typed")).props.value).toBe("ABC234");
    expect(mockRpc).not.toHaveBeenCalledWith("use_referral", expect.anything());
  });
  it("shows Ops what each neighbor cost, and who needs a decision", async () => {
    mockAnswers.neighbor_board = { terms: { friend_cents: 500, credit_cents: 700 }, joined: 5, ordered: 4, given_cents: 2400, used_cents: 500, close: 3, zips: [{ zip: "92660", joined: 5, ordered: 4, given_cents: 2400, stops_now: 6.5, stops_before: 4 }], waiting: [{ friend_id: "f1", friend: "Noa", referrer: "Kim", miles: 0.1 }], refused: [{ friend_id: "f2", friend: "Lee", referrer: "Kim", reason: "same_card" }] };
    mockAnswers.decide_neighbor = null;
    await render(<Neighbors />);
    expect(await screen.findByTestId("neighbors-cost")).toHaveTextContent(/\$6\.00/);
    expect(screen.getByText("6.5 stops a day now, 4 the four weeks before")).toBeOnTheScreen();
    expect(screen.getByText("Same card")).toBeOnTheScreen();
    await act(async () => { await fireEvent.press(screen.getByTestId("neighbor-give")); });
    expect(mockRpc).toHaveBeenCalledWith("decide_neighbor", { p_friend: "f1", p_give: true });
  });
});
