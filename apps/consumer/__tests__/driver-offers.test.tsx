import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { SUPPORT_PHONE } from "@rapidual/shared";
import { ThemeProvider } from "@rapidual/ui";
import { readOffer, readTrips } from "@/staff/data/offers";
import { OfferSheet, offerSpoken } from "@/staff/components/OfferSheet";
import { ArriveButton, clock, needsArrival, TripPanel } from "@/staff/components/TripPanel";
import { useOffers } from "@/staff/store/offers";
import { beat, setHeartbeats } from "@/staff/lib/location";

type Answer = { data: unknown; error: { message: string; hint?: string; code?: string } | null };
const mockAnswers: Record<string, (args: unknown) => Answer | Promise<Answer>> = {};
const mockCalls: [string, unknown][] = [];
jest.mock("@/lib/supabase", () => ({
  supabase: { rpc: (name: string, args: unknown) => { mockCalls.push([name, args]); return Promise.resolve(mockAnswers[name]?.(args) ?? { data: null, error: null }); } },
}));
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace, navigate: jest.fn() }) }));
jest.mock("@/staff/store/manifest", () => ({ useOps: { getState: () => ({ hydrate: jest.fn().mockResolvedValue(undefined) }) } }));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaProvider: View, SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }) };
});

const ROW = { id: "o1", leg: "pickup", pay_cents: 1234, trip_minutes: "21.4", trip_miles: "5.4", away_miles: "1.4", bags: 2, city: "Newport Beach", leave_at_door: true, seconds_left: 18.2 };
const TRIP = { job_id: "j1", leg: "pickup", state: "accepted", stop_id: "s1", pay_cents: 1234, handoff: "leave_at_door", wait_seconds_left: null, wait_fee_cents: 1000 };
const trip = (over: object = {}) => readTrips([{ ...TRIP, ...over }])[0]!;
jest.mock("expo-location", () => ({
  ...jest.requireActual("expo-location"),
  getCurrentPositionAsync: jest.fn().mockResolvedValue({ coords: { latitude: 33.621, longitude: -117.879 } }),
}));
const names = () => mockCalls.map(([n]) => n);
const show = (ui: React.ReactElement) => render(<ThemeProvider scheme="dark">{ui}</ThemeProvider>);

beforeEach(() => {
  for (const k of Object.keys(mockAnswers)) delete mockAnswers[k];
  mockCalls.length = 0;
  mockReplace.mockClear();
  useOffers.getState().reset();
  mockAnswers.can_take_offers = () => ({ data: true, error: null });
  mockAnswers.my_offer = () => ({ data: [ROW], error: null });
  mockAnswers.my_trips = () => ({ data: [], error: null });
});

describe("reading an offer", () => {
  it("shows one only when every number a driver decides on is there", () => {
    expect(readOffer([ROW])).toMatchObject({ payCents: 1234, minutes: 21.4, awayMiles: 1.4, secondsLeft: 18.2 });
    for (const missing of ["pay_cents", "trip_minutes", "trip_miles", "away_miles", "bags", "seconds_left"]) expect(readOffer([{ ...ROW, [missing]: null }])).toBeNull();
    expect(readOffer([{ ...ROW, seconds_left: 0 }])).toBeNull();
    expect(readOffer([])).toBeNull();
  });
});

describe("who gets offers", () => {
  it("asks the server, and shares nobody's position until it says yes", async () => {
    mockAnswers.can_take_offers = () => ({ data: null, error: { message: "function does not exist" } });
    mockAnswers.my_offer = () => ({ data: null, error: { message: "function does not exist" } });
    await useOffers.getState().check(true);
    expect(useOffers.getState()).toMatchObject({ allowed: false, offer: null });
    expect(await beat({ lat: 33.6, lng: -117.8 })).toBeNull();
    expect(names()).not.toContain("heartbeat");
  });

  it("sends a position at most every 12 seconds, and hears when the shift is over", async () => {
    mockAnswers.heartbeat = () => ({ data: false, error: null });
    setHeartbeats(true);
    expect(await beat({ lat: 33.6, lng: -117.8 })).toBe(false);
    expect(await beat({ lat: 33.7, lng: -117.8 })).toBeNull();
    expect(names().filter((n) => n === "heartbeat")).toHaveLength(1);
  });

  it("keeps a trip in hand when offers are switched off", async () => {
    mockAnswers.can_take_offers = () => ({ data: false, error: null });
    mockAnswers.my_offer = () => ({ data: [], error: null });
    mockAnswers.my_trips = () => ({ data: [TRIP], error: null });
    await useOffers.getState().check(true);
    expect(useOffers.getState().trips).toHaveLength(1);
  });
});

describe("the offer screen", () => {
  it("leads with the pay, and says it out loud", async () => {
    await useOffers.getState().check(true);
    const view = await show(<OfferSheet onAccept={jest.fn()} />);
    expect(view.getByTestId("offer-pay")).toHaveTextContent("$12.34");
    expect(view.getByText("About 21 min · 5.4 mi")).toBeTruthy();
    expect(view.getByText("Pick up 2 bags in Newport Beach")).toBeTruthy();
    expect(view.getByText("Bags are outside")).toBeTruthy();
    expect(offerSpoken(useOffers.getState().offer!)).toBe("New trip. $12.34. About 21 minutes. Pick up 2 bags in Newport Beach. 18 seconds to answer.");
  });

  it("takes one answer, however many taps", async () => {
    mockAnswers.accept_offer = () => ({ data: { ok: true, job_id: "j1" }, error: null });
    await useOffers.getState().check(true);
    const both = await Promise.all([useOffers.getState().accept(), useOffers.getState().accept()]);
    expect(both).toEqual(["j1", null]);
    expect(names().filter((n) => n === "accept_offer")).toHaveLength(1);
  });

  it("keeps the offer up when the signal drops, so the same tap can be sent again", async () => {
    mockAnswers.accept_offer = () => { throw new Error("network"); };
    await useOffers.getState().check(true);
    const view = await show(<OfferSheet onAccept={() => void useOffers.getState().accept()} />);
    await fireEvent.press(view.getByTestId("offer-accept"));
    expect(view.getByTestId("offer-error")).toHaveTextContent("No signal. Tap Accept again.");
    expect(view.getByTestId("offer-pay")).toBeTruthy();
  });

  it("never shows a driver the database's own words", async () => {
    mockAnswers.accept_offer = () => ({ data: null, error: { message: 'duplicate key value violates unique constraint "x"', code: "23505" } });
    await useOffers.getState().check(true);
    await useOffers.getState().accept();
    expect(useOffers.getState().error).toBe("That didn't go through. Tap Accept again.");
  });

  it("tells a driver on a route what the trip adds, not what it is", async () => {
    mockAnswers.my_offer = () => ({ data: [{ ...ROW, on_route: true }], error: null });
    await useOffers.getState().check(true);
    const view = await show(<OfferSheet onAccept={jest.fn()} />);
    expect(view.getByText("Adds about 21 min · 5.4 mi to your route")).toBeTruthy();
  });

  it("says when it's gone, whether someone else took it or time ran out", async () => {
    mockAnswers.accept_offer = () => ({ data: { ok: false, reason: "gone" }, error: null });
    await useOffers.getState().check(true);
    const view = await show(<OfferSheet onAccept={() => void useOffers.getState().accept()} />);
    await fireEvent.press(view.getByTestId("offer-accept"));
    expect(view.getByText("This trip is gone")).toBeTruthy();

    await act(async () => { useOffers.setState({ gone: false }); });
    mockAnswers.my_offer = () => ({ data: [{ ...ROW, id: "o2", seconds_left: 0.2 }], error: null });
    await act(async () => { await useOffers.getState().refresh(); });
    await waitFor(() => expect(view.getByTestId("offer-gone")).toBeTruthy());
  });

  it("closes on no thanks", async () => {
    await useOffers.getState().check(true);
    const view = await show(<OfferSheet onAccept={jest.fn()} />);
    await fireEvent.press(view.getByTestId("offer-decline"));
    expect(names()).toContain("decline_offer");
    expect(useOffers.getState()).toMatchObject({ offer: null, gone: false });
  });
});

describe("at the door", () => {
  it("asks for arrival before scanning, on a pickup only", () => {
    expect(needsArrival(trip())).toBe(true);
    expect(needsArrival(trip({ state: "en_route" }))).toBe(true);
    expect(needsArrival(trip({ state: "arrived" }))).toBe(false);
    expect(needsArrival(trip({ leg: "return" }))).toBe(false);
    expect(needsArrival(undefined)).toBe(false);
    expect(clock(252)).toBe("4:12");
  });

  it("lets a driver whose location is off carry on, with a note", async () => {
    mockAnswers.arrive_at_job = (args) => ((args as { p_reason: string | null }).p_reason ? { data: "arrived", error: null } : { data: null, error: { message: "You don't look close enough yet", hint: "far", code: "P0001" } });
    const view = await show(<ArriveButton trip={trip()} onError={jest.fn()} />);
    await fireEvent.press(view.getByTestId("trip-arrive"));
    await fireEvent.press(view.getByTestId("trip-far-yes"));
    expect(mockCalls.filter(([n]) => n === "arrive_at_job").map(([, a]) => (a as { p_reason: string | null }).p_reason)).toEqual([null, "location was off"]);
    // Checked against where they are now, not the last time the phone reported in.
    expect(names().slice(0, 2)).toEqual(["heartbeat", "arrive_at_job"]);
  });

  it("can't end a pickup before the wait is over", async () => {
    const early = await show(<TripPanel trip={trip({ state: "arrived", wait_seconds_left: 252 })} onError={jest.fn()} />);
    expect(early.getByText("No bags yet? Wait 4:12 more.")).toBeTruthy();
    expect(early.getByTestId("trip-no-bags")).toBeDisabled();
  });

  it("names the server's fee, and leaves the stop once it's ended", async () => {
    mockAnswers.no_bags_at_door = () => ({ data: 1000, error: null });
    const view = await show(<TripPanel trip={trip({ state: "arrived", wait_seconds_left: 0 })} onError={jest.fn()} />);
    await fireEvent.press(view.getByTestId("trip-no-bags"));
    expect(await view.findByText(/The customer pays a \$10\.00 waiting fee, and it goes to you\./)).toBeTruthy();
    await fireEvent.press(view.getByTestId("trip-empty-sheet-yes"));
    expect(mockReplace).toHaveBeenCalledWith("/(drive)/manifest");
  });

  it("sends a driver to support when their arrival couldn't be checked", async () => {
    mockAnswers.no_bags_at_door = () => ({ data: null, error: { message: "Call support to close this one", hint: "support", code: "P0001" } });
    const view = await show(<TripPanel trip={trip({ state: "arrived", wait_seconds_left: 0 })} onError={jest.fn()} />);
    await fireEvent.press(view.getByTestId("trip-no-bags"));
    await fireEvent.press(await view.findByTestId("trip-empty-sheet-yes"));
    expect(view.getByTestId("trip-empty-sheet-error")).toHaveTextContent(new RegExp(`Call ${SUPPORT_PHONE.replace(/[()]/g, "\\$&")}`));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("hands a trip back without a penalty", async () => {
    const view = await show(<TripPanel trip={trip()} onError={jest.fn()} />);
    await fireEvent.press(view.getByTestId("trip-drop"));
    expect(await view.findByText("We'll find another driver. It doesn't count against you.")).toBeTruthy();
    await fireEvent.press(view.getByTestId("trip-drop-sheet-yes"));
    expect(names()).toContain("drop_job");
  });
});
