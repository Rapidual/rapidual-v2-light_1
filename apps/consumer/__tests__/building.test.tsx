import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (mockAnswers[name] instanceof Error ? { data: null, error: { message: (mockAnswers[name] as Error).message, code: "P0001" }, status: 400 } : name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { message: "no" }, status: 404 }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a) } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
jest.mock("@/store/online", () => ({ useOnline: (pick: (s: { online: boolean }) => unknown) => pick({ online: true }), useTryAgain: () => undefined, useOnReconnect: () => undefined }));

import Desk from "../app/(building)/(tabs)/desk";
import ReportScreen from "../app/(building)/(tabs)/building-report";
import BuildingsScreen from "../app/(admin)/buildings";
import { atDesk, co2Words, nextStep, readDay, readReport, type Report } from "@/building/data";
import { useBuilding } from "@/building/store";
import { launchMode, modesFor, NO_ROLES } from "@/lib/modes";
import { ocToday } from "@/staff/lib/ocDate";

const stop = (over = {}) => ({ id: "s1", unit: "12B", kind: "return", state: "coming", from: null, by: "2026-12-28T02:00:00Z", bags: 2, driver: "Dana", spot: null, spot_code: null, done_at: null, handoffs: {}, ...over });
const day = (stops: unknown[]) => ({ day: ocToday(), today: ocToday(), stops });
const report = (over = {}) => ({ name: "Coast Tower", from: "2026-09-28", to: "2026-12-27", few: false, homes: 9, homes_ever: 12, units: 120, pickups: 20, returns: 19, stores: 4, bags: 51, stops: 43, visits: 30, desk: 11, code: "COAST", code_uses: 7, code_paid: 6, trips: 5, trips_waiting: 1, miles: 14.2, co2_kg: 5.7, measured: true, ...over });
const last = () => mockRpc.mock.calls.filter(([n]) => n.startsWith("desk_") && n !== "desk_day").at(-1);
beforeEach(() => { jest.clearAllMocks(); for (const k of Object.keys(mockAnswers)) delete mockAnswers[k]; useBuilding.setState({ status: "ready", chosen: null, list: [{ id: "b1", name: "Coast Tower", line1: "1000 Coast Hwy", city: "Newport Beach", driverNote: null }] }); });

describe("a front desk", () => {
  it("is its own mode, only for someone who works at one", () => {
    expect(modesFor(NO_ROLES).map((m) => m.mode)).toEqual(["customer"]);
    expect(modesFor({ ...NO_ROLES, building: true }).map((m) => m.mode)).toEqual(["customer", "building"]);
    expect(launchMode("building", NO_ROLES)).toBe("customer");
  });
  it("takes bags in from the driver, then gives them to the resident", async () => {
    mockAnswers.desk_day = day([stop()]); mockAnswers.desk_record = null;
    await render(<Desk />);
    expect(await screen.findByTestId("desk-stop-s1")).toHaveTextContent(/Unit 12B.*On the way.*Laundry coming back, 2 bags.*Driver: Dana/);
    expect(screen.queryByTestId("desk-to_home-s1")).toBeNull();
    await fireEvent.press(screen.getByTestId("desk-from_driver-s1"));
    // Our count is there to check, and theirs is what's saved.
    expect(screen.getByTestId("desk-bags-s1").props.value).toBe("2");
    await fireEvent.changeText(screen.getByTestId("desk-bags-s1"), "3");
    mockAnswers.desk_day = day([stop({ handoffs: { from_driver: { bags: 3, at: "2026-12-27T20:00:00Z" } } })]);
    await act(async () => { await fireEvent.press(screen.getByTestId("desk-save-s1")); });
    expect(last()).toEqual(["desk_record", { p_building: "b1", p_stop: "s1", p_event: "from_driver", p_bags: 3 }]);
    expect(screen.getByTestId("desk-waiting")).toHaveTextContent("At your desk, 1");
    expect(screen.getByTestId("desk-to_home-s1")).toBeOnTheScreen();
    await act(async () => { await fireEvent.press(screen.getByTestId("desk-undo-s1")); });
    expect(last()).toEqual(["desk_undo", { p_building: "b1", p_stop: "s1", p_event: "from_driver" }]);
  });
  it("sends the driver to a locker, and doesn't offer to take in what nobody's bringing yet", async () => {
    mockAnswers.desk_day = day([stop({ state: "planned", driver: null })]); mockAnswers.desk_spot = new Error("That one's already done.");
    await render(<Desk />);
    await fireEvent.press(await screen.findByTestId("desk-where-s1"));
    await fireEvent.changeText(screen.getByTestId("desk-spot-s1"), "Locker 12");
    await fireEvent.changeText(screen.getByTestId("desk-code-s1"), "9081");
    await act(async () => { await fireEvent.press(screen.getByTestId("desk-spot-save-s1")); });
    expect(last()).toEqual(["desk_spot", { p_building: "b1", p_stop: "s1", p_spot: "Locker 12", p_code: "9081" }]);
    expect(screen.getByTestId("desk-problem-s1")).toHaveTextContent("That one's already done.");
    expect(screen.queryByTestId("desk-from_driver-s1")).toBeNull();
  });
  it("knows the order of things", () => {
    const [s] = readDay(day([stop({ kind: "pickup", handoffs: { from_home: { bags: 2, at: "2026-12-27T20:00:00Z" } } })]))!.stops;
    expect(nextStep(s!)).toBe("to_driver");
    expect(atDesk(s!)).toBe(true);
    expect(readDay({ stops: [] })).toBeNull();
  });
});

describe("what the building can say", () => {
  it("shows real counts, with homes as a share of the units", async () => {
    mockAnswers.building_report = report();
    await render(<ReportScreen />);
    expect(await screen.findByTestId("report-ever")).toHaveTextContent(/12.*10% of 120 units/);
    expect(screen.getByTestId("report-green")).toHaveTextContent(/14\.2 miles not driven, about 13 lb of CO₂/);
    expect(screen.getByLabelText("Paid laundry orders, 6")).toBeOnTheScreen();
  });
  it("gives no numbers until there are three homes", async () => {
    mockAnswers.building_report = { name: "Coast Tower", few: true, needs: 3 };
    await render(<ReportScreen />);
    expect(await screen.findByTestId("report-few")).toHaveTextContent(/Numbers show once 3 homes/);
    expect(screen.queryByTestId("report-export")).toBeNull();
  });
  it("never fills in miles", () => {
    const words = (over: object) => co2Words(readReport(report(over)) as Report);
    expect(words({ measured: false, miles: null, co2_kg: null })).toMatch(/^Coming soon/);
    expect(words({ trips: 0, miles: null })).toBe("No shared trips yet.");
    expect(words({ miles: null })).toBe("Not measured yet. Check tomorrow.");
    expect(words({ miles: -2 })).toBe("Sharing trips didn't save miles this time.");
    // A report with a hole in it isn't a report.
    expect(readReport(report({ stops: undefined }))).toBeNull();
  });
});

describe("Ops", () => {
  it("adds someone by email, and sees a count that doesn't match", async () => {
    mockAnswers.admin_buildings = { on: false, buildings: [{ id: "b1", name: "Coast Tower", line1: "1000 Coast Hwy", city: "Newport Beach", zip: "92660", units: 120, code: null, driver_note: null, active: true, addresses: 3, people: [], counts: [{ stop_id: "s1", unit: "9C", day: "2026-12-27", theirs: 1, ours: 2, event: "from_driver" }] }] };
    mockAnswers.set_building_person = new Error("Nobody has an account with that email yet. Ask them to sign up in the app first.");
    await render(<BuildingsScreen />);
    expect(await screen.findByTestId("buildings-off")).toBeOnTheScreen();
    expect(screen.getByTestId("building-count-s1")).toHaveTextContent(/Unit 9C.*the desk counted 1, and we have 2/);
    await fireEvent.press(screen.getByTestId("building-person-b1"));
    await fireEvent.changeText(screen.getByTestId("building-email"), "desk@example.test");
    await act(async () => { await fireEvent.press(screen.getByTestId("building-email-add")); });
    expect(mockRpc).toHaveBeenCalledWith("set_building_person", { p_building: "b1", p_email: "desk@example.test", p_on: true });
    expect(screen.getByTestId("building-problem")).toHaveTextContent(/Nobody has an account/);
  });
});
