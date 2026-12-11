/**
 * QA re-gate of PR #18 @ 8374fdc. Targeted tests for the #17/#18 conflict files:
 * ops.ts (liveStopPoint), manifest.tsx (midpoint + broadcast), FallbackManifestMap, EarningsTabBar reach.
 * SYNTHETIC TEST DATA only. No network. No hosted Supabase.
 */
import { render } from "@testing-library/react-native";
import type { DriverManifest, ManifestStop } from "@rapidual/shared";

const mockBroadcast = jest.fn();
const mockMapProps = jest.fn();
const mockState: { stops: ManifestStop[]; live: { lat: number; lng: number } | null; depot: unknown } = { stops: [], live: null, depot: { status: "missing" } };

jest.mock("@/store/manifest", () => {
  const read = () => ({
    manifest: { routeId: "r1", routeName: "R", serviceDay: 3, driver: { name: "D", vehicle: "V" }, utilization: 0, stops: mockState.stops },
    world: { stops: [{ assignedDriverId: "d1", serviceDate: "2099-01-01", status: "pending", routeId: "r1" }], bags: [] },
    userId: "d1", hydrate: jest.fn(), live: false, sample: true, setDesk: jest.fn(), error: null,
    roles: { driver: true, washhq: true, admin: true },
  });
  return { useManifest: (sel: (s: unknown) => unknown) => sel(read()), useOps: (sel: (s: unknown) => unknown) => sel(read()) };
});
jest.mock("@/lib/ocDate", () => {
  const actual = jest.requireActual("@/lib/ocDate");
  return { ...actual, ocToday: () => "2099-01-01" };
});
jest.mock("@/lib/location", () => ({
  useDriverPosition: () => mockState.live,
  setActiveRoutes: () => undefined,
  startBackgroundLocation: async () => false,
  stopBackgroundLocation: async () => {},
}));
jest.mock("@/lib/broadcast", () => ({ useDriverBroadcast: (ids: readonly string[], p: unknown) => mockBroadcast(ids, p) }));
jest.mock("@/components/map/ManifestMap", () => ({ ManifestMap: (p: unknown) => { mockMapProps(p); return null; } }));
const mockPlanFull = jest.fn();
const mockPlanRem = jest.fn();
jest.mock("@/lib/optimize", () => {
  const actual = jest.requireActual("@/lib/optimize");
  return {
    planFullDay: (...a: unknown[]) => { mockPlanFull(...a); return actual.planFullDay(...a); },
    planRemaining: (...a: unknown[]) => { mockPlanRem(...a); return actual.planRemaining(...a); },
  };
});
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));
// A "ready" depot at the old mock WashHQ point: it must never reach the broadcast or the stop pins.
jest.mock("@/data/depot", () => {
  const actual = jest.requireActual("@/data/depot");
  return { ...actual, loadWashHq: async () => mockState.depot };
});

import Manifest from "../app/(app)/manifest";
import { classifyDepot } from "../src/data/depot";
import { liveStopPoint } from "../src/data/ops";
import { FallbackManifestMap } from "../src/components/map/FallbackManifestMap";
import { EarningsTabBar } from "../src/components/earnings/Chrome";

function st(id: string, over: Partial<ManifestStop> = {}): ManifestStop {
  return { id, seq: 1, kind: "laundry_pickup", customerName: "SYNTHETIC", address: id + " St", lat: null, lng: null, status: "upcoming", ...over } as ManifestStop;
}
const lastBroadcast = () => mockBroadcast.mock.calls[mockBroadcast.mock.calls.length - 1]![1] as null | { lat: number; lng: number };
const lastMapProps = () => mockMapProps.mock.calls[mockMapProps.mock.calls.length - 1]?.[0] as undefined | { stops: ManifestStop[]; driver: { lat: number; lng: number } };
const READY = (lat: number, lng: number) => ({ status: "ready", point: { lat, lng, addressLine: "SYNTHETIC" } });
beforeEach(() => { mockBroadcast.mockClear(); mockMapProps.mockClear(); mockPlanFull.mockClear(); mockPlanRem.mockClear(); mockState.live = null; mockState.stops = []; mockState.depot = READ_DEFAULT(); });
function READ_DEFAULT() { return { status: "ready", point: { lat: 33.73, lng: -117.87, addressLine: "x" } }; }

describe("ops.liveStopPoint (B-149)", () => {
  it("legacy_default becomes null even with the mock point present", () => {
    expect(liveStopPoint({ lat: 33.73, lng: -117.87, coord_source: "legacy_default" })).toEqual({ lat: null, lng: null });
  });
  it("keeps real sources and old rows with no source", () => {
    expect(liveStopPoint({ lat: 33.7, lng: -117.8, coord_source: "geocoded" })).toEqual({ lat: 33.7, lng: -117.8 });
    expect(liveStopPoint({ lat: 33.7, lng: -117.8, coord_source: null })).toEqual({ lat: 33.7, lng: -117.8 });
    expect(liveStopPoint({ lat: 33.7, lng: -117.8 })).toEqual({ lat: 33.7, lng: -117.8 });
  });
  it("null stays null", () => {
    expect(liveStopPoint({ lat: null, lng: null, coord_source: null })).toEqual({ lat: null, lng: null });
    expect(liveStopPoint({ lat: null, lng: null, coord_source: "legacy_default" })).toEqual({ lat: null, lng: null });
  });
});

describe("manifest broadcast and map (conflict resolution)", () => {
  it("no located stops and no GPS: broadcasts nothing, renders address-only card, no map", async () => {
    mockState.stops = [st("a"), st("b", { seq: 2 })];
    const view = await render(<Manifest />);
    expect(lastBroadcast()).toBeNull();
    expect(mockMapProps).not.toHaveBeenCalled();
    expect(view.getByTestId("address-only-route")).toBeOnTheScreen();
    expect(view.getByText("No map pin yet")).toBeOnTheScreen();
  });

  it("legacy_default stops (nulled by ops) behave as no location", async () => {
    mockState.stops = [st("a", { ...liveStopPoint({ lat: 33.73, lng: -117.87, coord_source: "legacy_default" }), coordSource: "legacy_default", status: "active" })];
    await render(<Manifest />);
    expect(lastBroadcast()).toBeNull();
    expect(mockMapProps).not.toHaveBeenCalled();
  });

  it("mix: only the located stop is a pin; broadcast is the active located stop", async () => {
    mockState.stops = [st("a", { lat: 33.7, lng: -117.8, status: "active" }), st("b", { seq: 2 })];
    await render(<Manifest />);
    expect(lastBroadcast()).toMatchObject({ lat: 33.7, lng: -117.8 });
    expect(lastMapProps()!.stops.map((s) => s.id)).toEqual(["a", "b"]); // map filters; unlocated shown as address-only
  });

  it("midpoint of the last located done stop and the active located stop", async () => {
    mockState.stops = [
      st("done1", { lat: 33.70, lng: -117.80, status: "done" }),
      st("unloc", { seq: 2, status: "done" }),
      st("act", { seq: 3, lat: 33.80, lng: -117.90, status: "active" }),
    ];
    await render(<Manifest />);
    const p = lastBroadcast()!;
    expect(p.lat).toBeCloseTo(33.75, 10);
    expect(p.lng).toBeCloseTo(-117.85, 10);
  });

  it("live GPS wins over the midpoint", async () => {
    mockState.live = { lat: 33.9, lng: -117.5 };
    mockState.stops = [st("done1", { lat: 33.70, lng: -117.80, status: "done" }), st("act", { seq: 2, lat: 33.80, lng: -117.90, status: "active" })];
    await render(<Manifest />);
    expect(lastBroadcast()).toMatchObject({ lat: 33.9, lng: -117.5 });
  });

  it("never broadcasts the mock depot or 0,0 for null-coordinate stops, even with a ready depot", async () => {
    mockState.stops = [st("a", { status: "active" })];
    await render(<Manifest />);
    for (const c of mockBroadcast.mock.calls) {
      const p = c[1] as null | { lat: number; lng: number };
      expect(p).toBeNull();
    }
  });

  it("with no located stops the earnings entry still exists on the Account screen tab bar", async () => {
    const view = await render(<EarningsTabBar current="account" />);
    expect(view.getByText("Earnings")).toBeOnTheScreen();
  });

  // B-164 (closed by #12 82b37f0 hasCoords -> isRoutableCoordinate): now plain it().
  it("B-164: a 0,0 stop must not be broadcast or pinned", async () => {
    mockState.stops = [st("z", { lat: 0, lng: 0, status: "active" })];
    await render(<Manifest />);
    expect(lastBroadcast()).toBeNull();
  });
  it("B-164: an out-of-range stop (lat 123) must not be broadcast", async () => {
    mockState.stops = [st("z", { lat: 123, lng: -117.8, status: "active" })];
    await render(<Manifest />);
    expect(lastBroadcast()).toBeNull();
  });
  // Defence in depth (S4): a stop that still carries coordSource legacy_default with a non-null point.
  it("S4: hasCoords ignores coordSource legacy_default if a point slips past ops.ts", async () => {
    mockState.stops = [st("l", { lat: 33.73, lng: -117.87, coordSource: "legacy_default", status: "active" })];
    await render(<Manifest />);
    expect(lastBroadcast()).toBeNull();
  });
});


describe("merge rules: depot, origin, cards, stop list (9c4fbaa)", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const listed = (view: { queryByTestId: (id: string) => unknown }, ids: string[]) => ids.forEach((id) => expect(view.queryByTestId("stop-card-" + id)).toBeTruthy());
  const base = () => [st("done1", { lat: 33.70, lng: -117.80, status: "done" }), st("act", { seq: 2, lat: 33.80, lng: -117.90, status: "active" }), st("bare", { seq: 3 })];

  it("planFullDay gets the real depot; origin is the live fix only (null without GPS, not the simulated midpoint)", async () => {
    mockState.depot = READY(33.9, -117.95);
    mockState.stops = base();
    const view = await render(<Manifest />);
    await settle();
    const calls = mockPlanFull.mock.calls;
    expect(calls.some((c) => c[1] && c[1].lat === 33.9 && c[1].lng === -117.95)).toBe(true); // depot reaches the planner after load
    for (const c of calls) expect(c[2]).toBeNull();
    for (const c of mockPlanRem.mock.calls) expect(c[1]).toBeNull();
    // a simulated midpoint exists and is broadcast, but is not used as the route origin
    expect(lastBroadcast()).not.toBeNull();
    listed(view, ["done1", "act", "bare"]);
  });

  it("with GPS, origin and remaining plan use the fix", async () => {
    mockState.live = { lat: 33.77, lng: -117.88 };
    mockState.stops = base();
    await render(<Manifest />);
    for (const c of mockPlanFull.mock.calls) expect(c[2]).toEqual({ lat: 33.77, lng: -117.88 });
    for (const c of mockPlanRem.mock.calls) expect(c[1]).toEqual({ lat: 33.77, lng: -117.88 });
  });

  it("depot missing: the address-not-set card shows and every stop still lists", async () => {
    mockState.depot = { status: "missing" };
    mockState.stops = base();
    const view = await render(<Manifest />);
    await settle();
    expect(view.getByTestId("washhq-address-missing")).toBeOnTheScreen();
    listed(view, ["done1", "act", "bare"]);
  });

  // FINDING B-241 (S3): the no-miles card is gone. planFullDay never returns null now, so miles/"Sequenced"
  // are shown with no depot, while the card above them says miles stay hidden.
  it("B-241: with no depot the miles are hidden (card copy says they are)", async () => {
    mockState.depot = { status: "missing" };
    mockState.stops = base();
    const view = await render(<Manifest />);
    await settle();
    expect(view.queryByText(/Sequenced ·/)).toBeNull();
    expect(view.getByText(/Route distance isn't available/)).toBeOnTheScreen();
  });

  // FINDING B-241: loadWashHq accepts any finite point, so 0,0 / out-of-range is "ready" and no card shows,
  // while the planner (usableDepot) silently drops it.
  it("B-241: a 0,0 depot from the database shows the address-not-set card", async () => {
    mockState.depot = READY(0, 0);
    mockState.stops = base();
    const view = await render(<Manifest />);
    await settle();
    expect(view.getByTestId("washhq-address-missing")).toBeOnTheScreen();
  });
  it("B-241: an out-of-range depot (lat 95) shows the address-not-set card", async () => {
    mockState.depot = READY(95, -117.9);
    mockState.stops = base();
    const view = await render(<Manifest />);
    await settle();
    expect(view.getByTestId("washhq-address-missing")).toBeOnTheScreen();
  });

  it("B-244: an outside-the-box depot is not ready, hides miles, and shows the card", async () => {
    const outside = { lat: 34.1963983, lng: -118.2618616 };
    expect(classifyDepot(outside.lat, outside.lng)).not.toBe("ready");
    mockState.depot = READY(outside.lat, outside.lng);
    mockState.stops = base();
    const view = await render(<Manifest />);
    await settle();
    expect(view.getByTestId("washhq-address-missing")).toBeOnTheScreen();
    expect(view.getByText("WashHQ is outside the service area")).toBeOnTheScreen();
    expect(view.queryByText(/Sequenced ·/)).toBeNull();
    expect(view.getByText(/Route distance isn't available/)).toBeOnTheScreen();
  });

  it("no located stops, no depot, no GPS: renders, lists every stop, broadcasts nothing", async () => {
    mockState.depot = { status: "missing" };
    mockState.stops = [st("a"), st("b", { seq: 2 })];
    const view = await render(<Manifest />);
    await settle();
    listed(view, ["a", "b"]);
    expect(view.getByTestId("washhq-address-missing")).toBeOnTheScreen();
    expect(lastBroadcast()).toBeNull();
  });

  // S4: a GPS fix that is itself 0,0 is used as the broadcast point and the route origin (origin is dropped by usableDepot, broadcast is not).
  it("S4: a live fix of 0,0 is not broadcast", async () => {
    mockState.live = { lat: 0, lng: 0 };
    mockState.stops = base();
    await render(<Manifest />);
    const p = lastBroadcast();
    expect(p === null || (p.lat !== 0 || p.lng !== 0)).toBe(true);
  });

  it("S4: an out-of-range live fix is not broadcast", async () => {
    mockState.live = { lat: 95, lng: -117.9 };
    mockState.stops = base();
    await render(<Manifest />);
    const p = lastBroadcast();
    expect(p === null || p.lat !== 95).toBe(true);
  });
});

describe("FallbackManifestMap with mixed stops", () => {
  const driver = { lat: 33.71, lng: -117.84 };
  it("draws located pins only; unlocated listed by address; no pin at the mock depot", async () => {
    const stops = [st("g", { lat: 33.7, lng: -117.85, status: "active" }), st("n", { seq: 2 }), st("l", { seq: 3, lat: null, lng: null, coordSource: "legacy_default" })];
    const view = await render(<FallbackManifestMap stops={stops} driver={driver} height={180} />);
    expect(view.getByTestId("map-pins").props.accessibilityLabel).toBe("g");
    expect(view.queryByTestId("pin-n")).toBeNull();
    expect(view.queryByTestId("pin-l")).toBeNull();
    expect(view.getByTestId("address-only-n")).toBeTruthy();
    expect(view.getByTestId("address-only-l")).toBeTruthy();
  });
  it("all unlocated: no pins, no crash", async () => {
    const view = await render(<FallbackManifestMap stops={[st("n")]} driver={driver} height={180} />);
    expect(view.getByTestId("map-pins").props.accessibilityLabel).toBe("");
  });
});
