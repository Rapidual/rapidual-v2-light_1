import { Linking, Platform } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ManifestStop, StopKind } from "@rapidual/shared";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, navigate: jest.fn() }) }));
const mockInvoke = jest.fn();
const mockRpc = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a), functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, auth: { getSession: jest.fn() } } }));
const mockStart = jest.fn(async (_id: string): Promise<string | null> => null);
const mockHydrate = jest.fn(async () => undefined);
jest.mock("@/staff/store/manifest", () => {
  const state = { startStop: (id: string) => mockStart(id), hydrate: () => mockHydrate(), userId: "d1", base: { stops: [], bags: [] }, world: { stops: [], bags: [] }, manifest: { stops: [] } };
  const useOps = Object.assign((pick: (s: unknown) => unknown) => pick(state), { getState: () => state });
  return { useOps, useManifest: useOps };
});
const mockShift = { status: "online" };
jest.mock("@/staff/store/shift", () => ({ useShift: (pick: (s: typeof mockShift) => unknown) => pick(mockShift) }));

import { NOTICE_MS, RouteDay } from "@/staff/route/RouteDay";
import { directionsUrl, MapsButtons, useMapsApp } from "@/staff/route/maps";
import { pinsOf } from "@/staff/route/RouteMap";
import { arrange, readAnswer, type DrivePlan } from "@/staff/route/plan";
import type { RouteDay as Day } from "@/staff/route/useRouteDay";
import { RouteOfferHost } from "@/staff/route/RouteOffer";
import { whatChanged } from "@/staff/route/RoutePlanHost";
import { useRoutePlan } from "@/staff/store/routePlan";
import { noticeArrival, setArrivalTarget, useArrivals } from "@/staff/store/arrivals";
import { ocToday } from "@/staff/lib/ocDate";
import { useOnline } from "@/store/online";

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const stop = (n: number, kind: StopKind, over: Partial<ManifestStop> = {}): ManifestStop => ({
  id: uuid(n), seq: n, kind, customerName: `Person ${n}`, address: `${n} Main St`, lat: (3360 + n) / 100, lng: -117.9, status: "upcoming", stopStatus: "pending", acceptedAt: "x", orderId: `o${n}`, bagCount: 2, ...over,
});
const stops = [stop(1, "laundry_pickup"), stop(2, "retail_store_pickup", { orderId: "shop", parcelCount: 1 }), stop(3, "retail_dropoff", { orderId: "shop", parcelCount: 1 }), stop(4, "laundry_return")];
const plan: DrivePlan = {
  date: "2026-12-28", at: "2026-12-28T17:40:00Z",
  stops: [{ id: uuid(2), kind: "retail_store_pickup", etaMin: 600, lateMin: 0 }, { id: uuid(3), kind: "retail_dropoff", etaMin: 615, lateMin: 0 }, { id: uuid(1), kind: "laundry_pickup", etaMin: 630, lateMin: 0 }, { id: null, kind: "depot_unload", etaMin: 650, lateMin: 0 }, { id: uuid(4), kind: "laundry_return", etaMin: 670, lateMin: 0 }],
};
const day = (over: Partial<Day> = {}): Day => ({ rows: arrange(stops, plan, 0), done: [], total: 4, aboard: 0, plan, times: true, busy: false, changes: 0, ...over });
const draw = (d: Day, washHq: Parameters<typeof RouteDay>[0]["washHq"] = null) => <RouteDay day={d} driver={null} washHq={washHq} accept={null} />;
const REAL = { lat: 33.68, lng: -117.85, addressLine: "1 Real St", placeholder: false };
const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);

beforeEach(() => {
  jest.clearAllMocks();
  useRoutePlan.getState().forget();
  useArrivals.setState({ waiting: [], seen: [] });
  useOnline.setState({ online: true });
  mockStart.mockResolvedValue(null);
});

describe("the day", () => {
  it("shows the next stop and every kind in the engine's order, with times", async () => {
    await render(draw(day()));
    expect(screen.getByTestId("next-stop-title")).toHaveTextContent("Store pickup");
    expect(screen.getByLabelText("Arrive about 10:00 AM")).toBeOnTheScreen();
    expect(screen.getAllByTestId(/^route-row-/).map((r) => r.props.testID.replace("route-row-", "").slice(-1))).toEqual(["3", "1", "0", "4"]);
    for (const kind of ["retail_store_pickup", "retail_dropoff", "laundry_pickup", "depot_unload", "laundry_return"]) expect(screen.getByTestId(`mark-${kind}`, { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByLabelText("Stop 2. Customer drop · 1 bag. Person 3. 3 Main St. about 10:15 AM")).toBeOnTheScreen();
    expect(screen.getByTestId("last-eta")).toHaveTextContent("Last stop about 11:10 AM");
  });

  it("shows an order and no times once the times can't be true, and says so", async () => {
    const { rerender } = await render(draw(day({ times: false })));
    expect(screen.queryByText(/AM/)).toBeNull();
    expect(screen.getByTestId("times-note")).toHaveTextContent("Arrival times come back when your route updates.");
    await act(async () => useOnline.setState({ online: false }));
    expect(screen.getByTestId("times-note")).toHaveTextContent("Arrival times come back when you have signal.");
    await rerender(draw(day()));
    expect(screen.getByTestId("times-note")).toHaveTextContent("No signal. Arrival times are from 9:40 AM.");
  });

  it("never sends anyone to a stand-in WashHQ", async () => {
    const only = day({ rows: arrange([], null, 3), aboard: 3 });
    const { rerender } = await render(draw(only, { ...REAL, placeholder: true }));
    expect(screen.getByText("Ask dispatch where. The address isn't set yet.")).toBeOnTheScreen();
    expect(screen.queryByTestId("maps-google")).toBeNull();
    expect(pinsOf(only.rows, { ...REAL, placeholder: true })).toEqual([]);
    await rerender(draw(only, REAL));
    expect(screen.getByText("1 Real St")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("maps-google"));
    expect(open).toHaveBeenCalledWith("https://www.google.com/maps/dir/?api=1&destination=33.68,-117.85&travelmode=driving");
  });

  it("starts the stop when they ask for directions, once", async () => {
    const { rerender } = await render(draw(day()));
    await fireEvent.press(screen.getByTestId("maps-apple"));
    expect(open).toHaveBeenCalledWith("https://maps.apple.com/?daddr=33.62,-117.9&dirflg=d");
    await waitFor(() => expect(mockStart).toHaveBeenCalledWith(uuid(2)));
    const going = stops.map((s) => (s.id === uuid(2) ? { ...s, stopStatus: "enroute" as const } : s));
    await rerender(draw(day({ rows: arrange(going, plan, 0) })));
    expect(screen.getByText("On the way")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("maps-apple"));
    expect(mockStart).toHaveBeenCalledTimes(1);
  });

  it("says when starting didn't work", async () => {
    mockStart.mockResolvedValue("This stop isn't on your route anymore.");
    await render(draw(day()));
    await fireEvent.press(screen.getByTestId("maps-apple"));
    expect(await screen.findByTestId("route-error")).toHaveTextContent("This stop isn't on your route anymore.");
  });

  it("says a route changed once, then gets out of the way", async () => {
    jest.useFakeTimers();
    try {
      const { rerender } = await render(draw(day({ changes: 2 })));
      expect(screen.queryByTestId("route-updated")).toBeNull();
      await rerender(draw(day({ changes: 3 })));
      expect(screen.getByTestId("route-updated")).toHaveTextContent(/Route updated\. Next: Store pickup/);
      await act(async () => { jest.advanceTimersByTime(NOTICE_MS + 500); });
      expect(screen.queryByTestId("route-updated")).toBeNull();
    } finally { jest.useRealTimers(); }
  });

  it("keeps finished stops out of the way, but there", async () => {
    const done = stop(5, "laundry_pickup", { status: "done", stopStatus: "completed" });
    await render(draw(day({ done: [done], total: 5 })));
    expect(screen.queryByTestId("done-list")).toBeNull();
    await fireEvent.press(screen.getByTestId("toggle-done"));
    await fireEvent.press(screen.getByLabelText("Done. Laundry pickup · 2 bags. Person 5"));
    expect(mockPush).toHaveBeenCalledWith(`/(drive)/stop/${uuid(5)}`);
  });

  it("gives the time a stop starts, not the time an early driver could be there", () => {
    const seen = readAnswer({ plan: { sequence: [{ id: uuid(1), kind: "laundry_pickup", seq: 1, etaMin: 639, waitMin: 201 }, { id: uuid(2), kind: "retail_dropoff", seq: 2, etaMin: 850 }] } }, ocToday());
    expect(seen?.stops.map((s) => s.etaMin)).toEqual([840, 850]);
  });

  it("puts two stops at one door on one pin", () => {
    const same = [stop(1, "laundry_pickup"), stop(2, "retail_dropoff", { lat: 33.61, lng: -117.9 }), stop(3, "laundry_return", { lat: null, lng: null })];
    expect(pinsOf(arrange(same, null, 0), REAL).map((p) => p.n)).toEqual(["1, 2", "4"]);
  });
});

describe("maps apps", () => {
  it("offers both on an iPhone, one on Android, and remembers the last one", async () => {
    const was = Platform.OS;
    await render(<MapsButtons place={stops[0]!} />);
    await fireEvent.press(screen.getByTestId("maps-google"));
    expect(useMapsApp.getState().app).toBe("google");
    await screen.unmount();
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    try {
      await render(<MapsButtons place={stops[0]!} />);
      expect(screen.queryByTestId("maps-apple")).toBeNull();
      expect(screen.getByTestId("maps-google")).toBeOnTheScreen();
    } finally { Object.defineProperty(Platform, "OS", { value: was, configurable: true }); }
  });
  it("goes by the address when there's no pin", () => {
    expect(directionsUrl({ lat: null, lng: null, address: "1 Main St, Irvine" }, "apple")).toBe("https://maps.apple.com/?daddr=1%20Main%20St%2C%20Irvine&dirflg=d");
  });
});

describe("the plan on this phone", () => {
  const saved = (at: string, ids: number[]) => ({ enabled: true, offers: false, plan: { computed_at: at, stops: ids.map((n, i) => ({ id: uuid(n), kind: "laundry_return", seq: i, eta_min: 600 + i })) } });
  const engine = (ids: number[]) => ({ data: { plan: { sequence: ids.map((n, i) => ({ id: uuid(n), kind: "laundry_return", seq: i, etaMin: 600 + i })) } }, error: null });
  const ids = () => useRoutePlan.getState().plan?.stops.map((s) => Number(s.id?.slice(-1)));

  it("is off on a server that doesn't have it, and keeps what it has with no signal", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "x" }, status: 404 });
    await useRoutePlan.getState().load("d1");
    expect(useRoutePlan.getState().enabled).toBe(false);
    mockRpc.mockResolvedValue({ data: saved("2026-12-28T17:00:00Z", [1, 2]), error: null });
    await useRoutePlan.getState().load("d1");
    mockRpc.mockResolvedValue({ data: null, error: { message: "Network request failed" }, status: 0 });
    await useRoutePlan.getState().load("d1");
    expect(ids()).toEqual([1, 2]);
  });
  it("belongs to one driver and one day", async () => {
    useRoutePlan.setState({ userId: "d1", enabled: true, plan: { ...plan, date: "2020-01-01" } });
    mockRpc.mockResolvedValue({ data: { enabled: true, plan: null }, error: null });
    await useRoutePlan.getState().load("d1");
    expect(useRoutePlan.getState().plan).toBeNull();
    useRoutePlan.setState({ plan: { ...plan, date: ocToday() } });
    mockRpc.mockResolvedValue({ data: null, error: { message: "down" }, status: 0 });
    await useRoutePlan.getState().load("d2");
    expect(useRoutePlan.getState()).toMatchObject({ userId: "d2", enabled: false, plan: null });
  });
  it("counts a change only when what's left moves", async () => {
    useRoutePlan.setState({ userId: "d1", enabled: true, plan: { ...plan, date: ocToday() } });
    mockInvoke.mockResolvedValue(engine([1, 2, 3]));
    await useRoutePlan.getState().again("added", null, null, [uuid(1), uuid(2), uuid(3)]);
    const before = useRoutePlan.getState().changes;
    mockInvoke.mockResolvedValue(engine([2, 1, 3]));
    await useRoutePlan.getState().again("completed", null, null, [uuid(2), uuid(3)]);
    expect(useRoutePlan.getState().changes).toBe(before);
    mockInvoke.mockResolvedValue(engine([1, 3, 2]));
    await useRoutePlan.getState().again("skipped", null, null, [uuid(2), uuid(3)]);
    expect(useRoutePlan.getState().changes).toBe(before + 1);
    mockInvoke.mockResolvedValue({ data: null, error: { message: "down" } });
    await useRoutePlan.getState().again("late", null, null, []);
    expect(ids()).toEqual([1, 3, 2]);
  });
  it("asks once more when something changes mid-answer, and never while off", async () => {
    await useRoutePlan.getState().again("added", null, null, []);
    expect(mockInvoke).not.toHaveBeenCalled();
    useRoutePlan.setState({ userId: "d1", enabled: true });
    let answer: (v: unknown) => void = () => undefined;
    mockInvoke.mockImplementationOnce(() => new Promise((ok) => { answer = ok; })).mockResolvedValue(engine([2]));
    const first = useRoutePlan.getState().again("added", null, null, []);
    await useRoutePlan.getState().again("skipped", null, null, []);
    await useRoutePlan.getState().again("completed", null, null, []);
    answer(engine([1]));
    await first;
    expect(mockInvoke.mock.calls.map((c) => c[1].body.trigger)).toEqual(["added", "completed"]);
    expect(ids()).toEqual([2]);
  });
  it("knows why to ask", () => {
    const m = (o: Record<string, string>) => new Map(Object.entries(o));
    expect(whatChanged(m({ a: "pending" }), m({ a: "pending", b: "pending" }))).toBe("added");
    expect(whatChanged(m({ a: "enroute", b: "pending" }), m({ a: "exception", b: "pending" }))).toBe("skipped");
    expect(whatChanged(m({ a: "enroute", b: "pending" }), m({ b: "pending" }))).toBe("skipped");
    expect(whatChanged(m({ a: "enroute" }), m({ a: "completed" }))).toBe("completed");
    expect(whatChanged(m({ a: "pending", b: "completed" }), m({ a: "enroute", b: "completed" }))).toBeNull();
  });
});

describe("getting there", () => {
  const door = { userId: "d1", stopId: uuid(1), lat: 33.61, lng: -117.9 };
  afterEach(() => setArrivalTarget(null));
  it("is noticed within 75 meters, once", async () => {
    mockInvoke.mockResolvedValue({ data: {}, error: null });
    setArrivalTarget(door);
    noticeArrival({ lat: 33.611, lng: -117.9 });
    expect(mockInvoke).not.toHaveBeenCalled();
    noticeArrival({ lat: 33.6105, lng: -117.9 });
    noticeArrival({ lat: 33.61, lng: -117.9 });
    await waitFor(() => expect(useArrivals.getState().waiting).toEqual([]));
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockInvoke.mock.calls[0][1].body).toMatchObject({ driver_id: "d1", events: [{ stop_id: uuid(1), kind: "arrive", source: "geofence", lat: 33.6105 }] });
  });
  it("waits for signal, then goes with the same id. A no from the server isn't asked again", async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsFetchError" } });
    useArrivals.getState().arrived("d1", uuid(1), "tap", null);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    const [waiting] = useArrivals.getState().waiting;
    await useArrivals.getState().flush("someone-else");
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError" } });
    await useArrivals.getState().flush("d1");
    expect(mockInvoke.mock.calls[1][1].body.events[0].client_event_id).toBe(waiting?.eventId);
    expect(useArrivals.getState().waiting).toEqual([]);
  });
});

describe("a group of stops", () => {
  const offer = { id: "f1", laundry_pickups: 2, laundry_returns: 0, store_pickups: 0, store_drops: 0, bags: 4, cities: ["Irvine"], added_minutes: 14, added_meters: 5200, pay_cents: null, seconds_left: 40 };
  const server = (next: unknown, answer: unknown = { ok: true }) => mockRpc.mockImplementation(async (name: string) => (name === "my_route_offer" ? { data: next, error: null } : { data: answer, error: null }));

  it("is never asked for while offers are off", async () => {
    server(offer);
    await render(<RouteOfferHost />);
    expect(mockRpc).not.toHaveBeenCalled();
  });
  it("shows what it adds, no made-up pay, and takes yes", async () => {
    server(offer);
    useRoutePlan.setState({ userId: "d1", enabled: true, offers: true });
    await render(<RouteOfferHost />);
    expect(await screen.findByTestId("route-offer-title")).toHaveTextContent("2 stops in Irvine");
    expect(screen.getByTestId("route-offer-adds")).toHaveTextContent("Adds about 14 min · 3.2 mi");
    expect(screen.getByTestId("route-offer-pay")).toHaveTextContent("Pay isn't set yet");
    server(null);
    await fireEvent.press(screen.getByTestId("route-offer-accept"));
    await waitFor(() => expect(mockHydrate).toHaveBeenCalled());
    expect(mockRpc).toHaveBeenCalledWith("answer_route_offer", { p_offer: "f1", p_accept: true });
    expect(screen.queryByTestId("route-offer")).toBeNull();
  });
  it("says when someone else got them, and keeps the card when the tap didn't send", async () => {
    server(offer, { ok: false, reason: "gone" });
    useRoutePlan.setState({ userId: "d1", enabled: true, offers: true });
    await render(<RouteOfferHost />);
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: "down" } });
    await fireEvent.press(await screen.findByTestId("route-offer-accept"));
    expect(await screen.findByTestId("route-offer-error")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("route-offer-accept"));
    expect(await screen.findByTestId("route-offer-gone")).toBeOnTheScreen();
    expect(mockHydrate).not.toHaveBeenCalled();
  });
  it("doesn't show half a card", async () => {
    server({ ...offer, laundry_pickups: "x" });
    useRoutePlan.setState({ userId: "d1", enabled: true, offers: true });
    await render(<RouteOfferHost />);
    await waitFor(() => expect(mockRpc).toHaveBeenCalled());
    expect(screen.queryByTestId("route-offer")).toBeNull();
  });
});
