/** QA #18 be1eaea (merge of #48 7ac4419 into cec4b73): manifest behaviour. SYNTHETIC TEST DATA. No network. */
import { render } from "@testing-library/react-native";
import type { ManifestStop } from "@rapidual/shared";

const mockBroadcast = jest.fn();
const mockMapProps = jest.fn();
const mockState: { stops: ManifestStop[]; live: { lat: number; lng: number } | null; depot: unknown; plan: null | ((real: any) => any) } = { stops: [], live: null, depot: { status: "missing" }, plan: null };
jest.mock("@/staff/store/manifest", () => {
  const read = () => ({
    manifest: { routeId: "r1", routeName: "R", serviceDay: 3, driver: { name: "D", vehicle: "V" }, utilization: 0, stops: mockState.stops },
    world: { stops: [{ assignedDriverId: "d1", serviceDate: "2099-01-01", status: "pending", routeId: "r1" }], bags: [] },
    userId: "d1", hydrate: jest.fn(), live: false, sample: true, setDesk: jest.fn(), error: null, roles: { driver: true, washhq: true, admin: true },
  });
  return { useManifest: (sel: (s: unknown) => unknown) => sel(read()), useOps: (sel: (s: unknown) => unknown) => sel(read()) };
});
jest.mock("@/staff/lib/ocDate", () => { const a = jest.requireActual("@/staff/lib/ocDate"); return { ...a, ocToday: () => "2099-01-01" }; });
jest.mock("@/staff/lib/location", () => ({ useDriverPosition: () => mockState.live, setActiveRoutes: () => undefined, setNextStop: () => undefined, startBackgroundLocation: async () => false, stopBackgroundLocation: async () => {} }));
jest.mock("@/staff/lib/broadcast", () => ({ useDriverBroadcast: (ids: readonly string[], p: unknown) => mockBroadcast(ids, p) }));
jest.mock("@/staff/components/map/ManifestMap", () => ({ ManifestMap: (p: unknown) => { mockMapProps(p); return null; } }));
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));
jest.mock("@/staff/data/depot", () => { const a = jest.requireActual("@/staff/data/depot"); return { ...a, loadWashHq: async () => mockState.depot }; });
jest.mock("@/staff/lib/optimize", () => {
  const actual = jest.requireActual("@/staff/lib/optimize");
  return {
    planFullDay: (...a: unknown[]) => { const real = actual.planFullDay(...a); return mockState.plan ? mockState.plan(real) : real; },
    planRemaining: (...a: unknown[]) => { const real = actual.planRemaining(...a); return mockState.plan ? { ...real, ...(mockState.plan as any).remaining } : real; },
  };
});
import ManifestScreen from "../../app/(drive)/(tabs)/manifest";
import { DriverPresence } from "@/staff/components/DriverPresence";
import { useShift } from "@/staff/store/shift";

// The layout mounts DriverPresence beside every driver screen.
const Manifest = () => <><DriverPresence /><ManifestScreen /></>;
beforeEach(() => { useShift.setState({ status: "online", startedAt: "2099-01-01T17:00:00Z", busy: false, error: null }); });

const st = (id: string, over: Partial<ManifestStop> = {}): ManifestStop => ({ id, seq: 1, kind: "laundry_pickup", customerName: "SYNTHETIC", address: id + " St", acceptedAt: "2099-01-01T16:00:00Z", lat: null, lng: null, status: "upcoming", ...over }) as ManifestStop;
const READY = (lat: number, lng: number) => ({ status: "ready", point: { lat, lng, addressLine: "SYNTHETIC" } });
const IN = { lat: 33.7, lng: -117.8 }, IN2 = { lat: 33.65, lng: -117.9 }, LA = { lat: 34.0522, lng: -118.2437 }, LB = { lat: 33.7701, lng: -118.1937 };
const OUT_TEXT = "Outside service area - navigate by address";
const flush = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => { mockBroadcast.mockClear(); mockMapProps.mockClear(); mockState.live = null; mockState.stops = []; mockState.depot = { status: "missing" }; mockState.plan = null; });
const lastB = () => mockBroadcast.mock.calls[mockBroadcast.mock.calls.length - 1]![1] as null | { lat: number; lng: number; nextOrderId: string | null; etaMinutes: number | null };
async function dump(label: string) {
  const v = await render(<Manifest />); await flush(); await flush();
  const out = {
    label,
    miles: v.queryAllByText(/Sequenced · /).map((n) => (n.props.children as unknown[]).join("")),
    remaining: v.queryAllByText(/ mi$/).length, hidden: v.queryAllByTestId("route-miles-hidden").length,
    depotCards: v.queryAllByTestId("washhq-address-missing").length,
    outsideText: v.queryAllByText(OUT_TEXT).length,
    cards: v.queryAllByTestId(/^stop-card-/).map((n) => String(n.props.testID).replace("stop-card-", "")),
    broadcast: lastB(),
  };
  console.log("BE1 " + JSON.stringify(out));
  return { v, out };
}

describe("#18 be1eaea manifest with #48 7ac4419", () => {
  it("A baseline: depot in OC, stops in OC -> miles shown, no outside text, one card set", async () => {
    mockState.depot = READY(33.68, -117.9); mockState.stops = [st("a", IN), st("b", { ...IN2, seq: 2 })];
    const { out } = await dump("A");
    expect(out.miles).toHaveLength(1); expect(out.hidden).toBe(0); expect(out.depotCards).toBe(0); expect(out.outsideText).toBe(0);
  });
  it("B depot row outside: ONE depot card (outside wording), miles card hidden, no Sequenced/miles anywhere", async () => {
    mockState.depot = { status: "outside", point: { lat: LA.lat, lng: LA.lng, addressLine: "x" } }; mockState.stops = [st("a", IN), st("b", { ...IN2, seq: 2 })];
    const { v, out } = await dump("B");
    expect(out.miles).toHaveLength(0); expect(out.depotCards).toBe(1); expect(out.hidden).toBe(1);
    expect(v.getAllByText("WashHQ is outside the service area").length).toBeGreaterThan(0);
    expect(v.queryAllByText(/\d+(\.\d+)? mi/)).toHaveLength(0);
  });
  it("B2 depot row outside through the REAL classifier (ready row with outside coordinates) -> same single card", async () => {
    mockState.depot = READY(LA.lat, LA.lng); mockState.stops = [st("a", IN)];
    const { out } = await dump("B2 ready-but-outside");
    expect(out.miles).toHaveLength(0);
    expect(out.depotCards).toBe(1);
  });
  it("C laundry stop outside: stays in list with outside badge, miles card keeps the outside note once, nothing sent without GPS", async () => {
    mockState.depot = READY(33.68, -117.9); mockState.stops = [st("a", IN), st("la", { ...LA, seq: 2 })];
    const { v, out } = await dump("C");
    expect(out.cards).toEqual(["a", "la"]);
    expect(out.miles).toHaveLength(1);
    expect(v.getAllByText(OUT_TEXT).length).toBe(2); // one note on the card, one badge on the stop
    expect(out.broadcast).toBeNull();
  });
  it("D depot missing: miles hidden + address-not-set card (one each)", async () => {
    mockState.stops = [st("a", IN)];
    const { out } = await dump("D");
    expect(out.hidden).toBe(1); expect(out.depotCards).toBe(1); expect(out.miles).toHaveLength(0);
  });
  it("E GPS outside the box, everything else in area: is the 'Outside service area' note shown?", async () => {
    mockState.depot = READY(33.68, -117.9); mockState.live = LB; mockState.stops = [st("a", { ...IN, seq: 1 }), st("b", { ...IN2, seq: 2 })];
    const { out } = await dump("E gps outside");
    console.log("BE1-E outsideTextCount=" + out.outsideText + " (no stop is outside)");
    expect(out.broadcast).toMatchObject(LB);
  });
  it("F retail order with one leg outside: inside leg listed with no badge and no reason?", async () => {
    mockState.depot = READY(33.68, -117.9);
    mockState.stops = [st("p", { ...IN, kind: "retail_store_pickup", orderId: "o1", parcelCount: 1 } as any), st("d", { ...LA, kind: "retail_dropoff", orderId: "o1", parcelCount: 1, seq: 2 } as any), st("x", { ...IN2, seq: 3 })];
    const { v, out } = await dump("F");
    expect(out.cards.sort()).toEqual(["d", "p", "x"]);
    const pCard = v.getByTestId("stop-card-p");
    const text = JSON.stringify(pCard.props.accessibilityLabel);
    console.log("BE1-F inside-leg badge count in whole screen for OUT_TEXT=" + out.outsideText + " ; p label=" + text);
  });
  it("G unmeasured depot can never show miles: depot present but depotLegsUnmeasured, or null distance/duration -> hidden card", async () => {
    mockState.depot = READY(33.68, -117.9); mockState.stops = [st("a", IN)];
    for (const patch of [{ depotLegsUnmeasured: true }, { distanceMiles: null }, { durationMinutes: null }]) {
      mockState.plan = (real: any) => ({ ...real, ...patch });
      const { out } = await dump("G " + JSON.stringify(patch));
      expect(out.miles).toHaveLength(0); expect(out.hidden).toBeGreaterThan(0);
    }
  });
  it("H no started stop: the fix is sent with no arrival time, never 0", async () => {
    mockState.depot = READY(33.68, -117.9); mockState.live = IN; mockState.stops = [st("a", { ...IN2, status: "upcoming" })];
    const fn: any = (real: any) => real; fn.remaining = { durationMinutes: null };
    mockState.plan = fn;
    const { out } = await dump("H");
    expect(out.broadcast).toMatchObject({ ...IN, nextOrderId: null, etaMinutes: null });
  });
  it("I lone active stop outside: no pin, no broadcast of its point", async () => {
    mockState.depot = READY(33.68, -117.9); mockState.stops = [st("la", { ...LA, status: "active" })];
    const { out } = await dump("I");
    expect(out.broadcast).toBeNull();
    expect(mockMapProps).not.toHaveBeenCalled();
  });
});
