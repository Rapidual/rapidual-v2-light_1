import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Share } from "react-native";

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]),
}));
jest.mock("@/components/map/TrackMap", () => ({ TrackMap: () => { const { View } = jest.requireActual("react-native"); return <View testID="track-map" />; } }));
const mockAnswers: Record<string, unknown> = {};
const mockRpc = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? { data: mockAnswers[name], error: null, status: 200 } : { data: null, error: { code: "", message: "Network request failed" }, status: 0 }));
const mockInvoke = jest.fn(async (name: string, _args?: unknown) => (name in mockAnswers ? { data: mockAnswers[name], error: null } : { data: null, error: { message: "off" } }));
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (n: string, a: unknown) => mockRpc(n, a), functions: { invoke: (n: string, a: unknown) => mockInvoke(n, a) } } }));
const mockApply = jest.fn();
jest.mock("@/store/promo", () => ({ usePromo: { getState: () => ({ apply: mockApply, hydrateOffers: jest.fn() }) } }));

import Refer from "../app/refer";
import { RatePrompt } from "@/components/track/RatePrompt";
import { ActiveHero, NowHero } from "@/components/onDemand/NowHero";
import { ImpactLine } from "@/components/home/ImpactLine";
import { forgetDelight, readDelight, refreshDelight } from "@/lib/delight";
import { readLaundryTracking } from "@/data/laundryTracking";
import { readPickupEta } from "@/data/pickupQuote";
import { readReferral } from "@/data/referral";
import { legDate, trackingHeadline, type TrackedOrder } from "@/data/track";
import { useActivity } from "@/store/activity";
import { useImpact } from "@/store/impact";

const TERMS = { minBags: 2, maxBags: 6, tripFeeCents: 1499, nightFeeCents: 0, readyBy: "2026-12-29" };
const turnOn = async (what: Record<string, boolean>) => { mockAnswers.delight = { ...what }; forgetDelight(); await refreshDelight(); };
beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  for (const k of Object.keys(mockAnswers)) delete mockAnswers[k];
  forgetDelight();
});

describe("the switches", () => {
  it("are off for anything but a yes, and a lost answer changes nothing", async () => {
    expect(readDelight(null)).toEqual({ eta: false, stages: false, home: false, referrals: false });
    expect(readDelight({ eta: "true", home: true })).toEqual({ eta: false, stages: false, home: true, referrals: false });
    await turnOn({ eta: true });
    delete mockAnswers.delight;
    await refreshDelight(Date.now() + 120_000);
    await refreshDelight(Date.now() + 1);
    expect(mockRpc).toHaveBeenCalledTimes(2);
    const view =     await render(<NowHero addressId="a1" bags={2} terms={TERMS} />);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    await view.unmount();
  });
});

describe("when they'll be here", () => {
  const order = (over: Partial<TrackedOrder>): TrackedOrder => ({ id: "o1", routeId: "r", stage: "scheduled", bagCount: 2, scheduledFor: "2026-12-28T18:00:00Z", address: null, driver: null, pickup: { serviceDate: "2026-12-28", driverId: "d", completedAt: null }, back: { serviceDate: "2026-12-29", driverId: null, completedAt: null }, photos: [], stepTimes: {}, bagScans: {}, ...over });
  const t = (over = {}) => readLaundryTracking({ leg: "pickup", driver: "Dana", vehicle: null, plate: null, picked_up: false, stops_ahead: 3, eta_min: 680, at: null, door: null, ...over })!;
  it("says a time only when the routing engine gave one", () => {
    // 10:00 AM Pacific. The fixture ETA of 11:20 AM is inside the 90-minute countdown.
    const now = new Date("2026-12-25T18:00:00Z");
    expect(trackingHeadline(order({}), t())).toEqual({ label: "Your driver arrives", value: "About 11:20 AM", detail: "Dana has 3 stops before yours.", live: false });
    expect(trackingHeadline(order({}), t({ eta_min: null, stops_ahead: 1 }))).toMatchObject({ value: "Today", detail: "Dana has 1 stop before yours." });
    expect(trackingHeadline(order({}), t({ eta_min: null, stops_ahead: 0 }))).toMatchObject({ value: "You're next", detail: "You're Dana's next stop." });
    expect(trackingHeadline(order({ stage: "driver_enroute_delivery" }), t({ leg: "return", stops_ahead: 0, at: { lat: 33, lng: -117 } }), now)).toEqual({ label: "Your laundry is about", value: "80 min away", detail: "Around 11:20 AM. Dana is on the way.", live: true });
    expect(trackingHeadline(order({ stage: "driver_enroute_delivery" }), t({ leg: "return", stops_ahead: 0, eta_min: null, at: { lat: 33, lng: -117 } }), now)).toEqual({ label: "Your laundry arrives", value: "You're next", detail: "Dana is on the way.", live: true });
  });
  it("asks only on the day someone is coming", () => {
    expect(legDate(order({}))).toBe("2026-12-28");
    expect(legDate(order({ stage: "washing" }))).toBe("2026-12-29");
    expect(legDate(order({ stage: "delivered" }))).toBeNull();
  });
  it("shows minutes before a pickup only from the live map", () => {
    const live = { contract: "routing.v1", pickupEtaSource: "mapbox", pickupEtaMin: 12 };
    expect(readPickupEta(live)).toBe(12);
    for (const bad of [null, {}, { ...live, pickupEtaSource: null }, { ...live, pickupEtaMin: null }, { ...live, contract: "v2" }, { ...live, pickupEtaMin: 0 }]) expect(readPickupEta(bad)).toBeNull();
  });
});

describe("the top of Home", () => {
  it("is one button for now, for a bag count a driver can take", async () => {
    mockAnswers["quote-pickup-eta"] = { contract: "routing.v1", pickupEtaSource: "mapbox", pickupEtaMin: 12 };
    await render(<NowHero addressId="a1" bags={9} terms={TERMS} />);
    await waitFor(() => expect(screen.getByTestId("home-now-detail")).toHaveTextContent("A driver can be there in about 12 min. From $27.99."));
    await fireEvent.press(screen.getByTestId("home-pickup-now"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/pickup-now", params: { bags: "6" } });
  });
  it("says nothing about minutes it doesn't have", async () => {
    await render(<NowHero addressId="a1" bags={2} terms={TERMS} />);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalled());
    expect(screen.getByTestId("home-now-detail")).toHaveTextContent(/A driver comes to your door|No time is guessed/);
    expect(screen.getByTestId("home-now-detail")).toHaveTextContent(/From \$27\.99/);
  });
  it("does not promise now at night without a live estimate", async () => {
    jest.useFakeTimers({ now: new Date("2027-01-06T10:00:00Z") }); // 2 AM Pacific
    await render(<NowHero addressId="a1" bags={2} terms={{ ...TERMS, nightFeeCents: 500 }} />);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalled());
    expect(screen.getByTestId("home-now-detail")).toHaveTextContent(/No time is guessed/);
    expect(screen.getByTestId("home-now-detail")).toHaveTextContent(/Night fee \$5\.00/);
    expect(screen.queryByText("Laundry, picked up now")).toBeNull();
    jest.useRealTimers();
  });
  it("shows a driver on the way, on the map once their phone reports in", async () => {
    const job = { id: "j", state: "en_route" as const, orderId: "o1", addressId: "a1", bags: 2, totalCents: 2799, cancelFeeCents: 0, returnMode: "scheduled" as const };
    const who = { firstName: "Dana", vehicle: null, plate: null, at: null };
    const view = await render(<ActiveHero job={job} driver={who} door={{ lat: 33.6, lng: -117.9 }} />);
    expect(view.getByText("Dana is on the way")).toBeOnTheScreen();
    expect(view.queryByTestId("track-map")).toBeNull();
    await view.rerender(<ActiveHero job={job} driver={{ ...who, at: { lat: 33.62, lng: -117.9 } }} door={{ lat: 33.6, lng: -117.9 }} />);
    expect(view.getByTestId("track-map", { includeHiddenElements: true })).toBeOnTheScreen();
    expect(view.queryByText(/mi away/)).toBeNull();
  });
  it("counts only what was counted, and has no miles until a route was measured", async () => {
    const snap = { ordersCounted: 3, bagsWashed: 7, storeStopsShared: 1, dualDays: 1, milesSaved: 4, co2Kg: 1.6, depotConfigured: false };
    useImpact.setState({ snapshot: snap as never, status: "ready", fetchedAt: Date.now() });
    await render(<ImpactLine />);
    expect(screen.getByText("7 bags washed · 1 store stop on the same trips")).toBeOnTheScreen();
    useImpact.setState({ snapshot: { ...snap, bagsWashed: 0 } as never });
    await waitFor(() => expect(screen.queryByTestId("home-impact")).toBeNull());
  });
});

describe("after it's home", () => {
  it("one tap on the stars opens the rating with them filled in, once", async () => {
    useActivity.setState({ items: [{ id: "o1", kind: "laundry", rated: false }] as never });
    await render(<RatePrompt orderId="o1" />);
    await fireEvent.press(screen.getByTestId("track-rate-star-4"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/rate/[id]", params: { id: "o1", stars: "4" } });
    useActivity.setState({ items: [{ id: "o1", kind: "laundry", rated: true }] as never });
    await waitFor(() => expect(screen.queryByTestId("track-rate")).toBeNull());
  });
});

describe("bringing a friend", () => {
  const row = { code: "ABC234", friend_cents: 500, credit_cents: 750, joined: 2, earned_cents: 750, can_use_code: false, credits: [{ code: "CR750-AAAAAA", cents: 750, reason: "thanks", used: false }, { code: "CR500-BBBBBB", cents: 500, reason: "friend", used: true }] };
  it("shows nobody half an offer", () => {
    expect(readReferral({ ...row, credit_cents: null })).toBeNull();
    expect(readReferral(null)).toBeNull();
    expect(readReferral(row)?.credits).toHaveLength(2);
  });
  it("shares the code, says what's earned, and uses a credit on the next pickup", async () => {
    mockAnswers.my_referral = row;
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" });
    await render(<Refer />);
    expect(await screen.findByText("Give $5, get $7.50")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("refer-share"));
    expect(share.mock.calls[0]![0]).toEqual({ message: "Try Rapidual for laundry pickup. Use my code ABC234 for $5 off your first pickup." });
    expect(screen.getByText("$7.50 to use")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("refer-use"));
    expect(mockApply).toHaveBeenCalledWith("CR750-AAAAAA");
    expect(screen.queryByTestId("refer-enter")).toBeNull();
  });
  it("takes a friend's code before a first pickup, and says the server's reason when it won't", async () => {
    mockAnswers.my_referral = { ...row, joined: 0, credits: [], can_use_code: true };
    await render(<Refer />);
    await fireEvent.changeText(await screen.findByTestId("refer-typed"), "xyz");
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: "P0001", message: "That code isn't valid." }, status: 400 } as never);
    await fireEvent.press(screen.getByTestId("refer-enter-go"));
    expect(await screen.findByTestId("refer-said")).toHaveTextContent("That code isn't valid.");
    mockAnswers.use_referral = 500;
    await fireEvent.changeText(screen.getByTestId("refer-typed"), " qrs234 ");
    await fireEvent.press(screen.getByTestId("refer-enter-go"));
    await waitFor(() => expect(screen.getByTestId("refer-said")).toHaveTextContent("You have $5 off your first pickup."));
    expect(mockRpc).toHaveBeenCalledWith("use_referral", { p_code: "qrs234" });
  });
  it("says so when it's off, and offers a retry when it can't tell", async () => {
    mockAnswers.my_referral = null;
    const off = await render(<Refer />);
    expect(await off.findByTestId("refer-off")).toBeOnTheScreen();
    await off.unmount();
    delete mockAnswers.my_referral;
    await render(<Refer />);
    expect(await screen.findByTestId("refer-error")).toBeOnTheScreen();
  });
});
