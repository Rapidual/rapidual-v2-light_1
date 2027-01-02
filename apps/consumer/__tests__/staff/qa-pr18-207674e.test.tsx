/** QA re-gate of PR #18 @ 207674e: B-244 and B-250. REAL loadWashHq and supabase row mocked. SYNTHETIC. */
import { render } from "@testing-library/react-native";
import type { ManifestStop } from "@rapidual/shared";

const mockBroadcast = jest.fn();
const mockState: { stops: ManifestStop[]; live: { lat: number; lng: number } | null } = { stops: [], live: null };
const mockRow: { data: unknown; error: unknown } = { data: null, error: null };

jest.mock("@/staff/store/manifest", () => {
  const read = () => ({
    manifest: { routeId: "r1", routeName: "R", serviceDay: 3, driver: { name: "D", vehicle: "V" }, utilization: 0, stops: mockState.stops },
    world: { stops: [{ assignedDriverId: "d1", serviceDate: "2099-01-01", status: "pending", routeId: "r1" }], bags: [] },
    userId: "d1", hydrate: jest.fn(), live: false, sample: true, setDesk: jest.fn(), error: null,
    roles: { driver: true, washhq: true, admin: true },
  });
  return { useManifest: (sel: (s: unknown) => unknown) => sel(read()), useOps: (sel: (s: unknown) => unknown) => sel(read()) };
});
jest.mock("@/staff/lib/ocDate", () => { const actual = jest.requireActual("@/staff/lib/ocDate"); return { ...actual, ocToday: () => "2099-01-01" }; });
jest.mock("@/staff/lib/location", () => ({ useDriverPosition: () => mockState.live, setActiveRoutes: () => undefined, setNextStop: () => undefined, startBackgroundLocation: async () => false, stopBackgroundLocation: async () => {} }));
jest.mock("@/staff/lib/broadcast", () => ({ useDriverBroadcast: (ids: readonly string[], p: unknown) => mockBroadcast(ids, p) }));
jest.mock("@/staff/components/map/ManifestMap", () => ({ ManifestMap: () => null }));
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));
jest.mock("@/staff/data/ops", () => ({
  supabaseConfigured: () => true,
  liveStopPoint: (r: { lat: number | null; lng: number | null }) => ({ lat: r.lat, lng: r.lng }),
}));
jest.mock("@/lib/supabase", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mockRow.data, error: mockRow.error }) }) }) }) },
}));

import ManifestScreen from "../../app/(drive)/(tabs)/manifest";
import { DriverPresence } from "@/staff/components/DriverPresence";
import { useShift } from "@/staff/store/shift";

// The layout mounts DriverPresence beside every driver screen.
const Manifest = () => <><DriverPresence /><ManifestScreen /></>;
beforeEach(() => { useShift.setState({ status: "online", startedAt: "2099-01-01T17:00:00Z", busy: false, error: null }); });
import { classifyDepot, loadWashHq } from "../../src/staff/data/depot";

function st(id: string, over: Partial<ManifestStop> = {}): ManifestStop {
  return { id, seq: 1, kind: "laundry_pickup", customerName: "SYNTHETIC", address: id + " St", acceptedAt: "2099-01-01T16:00:00Z", lat: null, lng: null, status: "upcoming", ...over } as ManifestStop;
}
const stops = () => [st("done1", { lat: 33.70, lng: -117.80, status: "done" }), st("act", { seq: 2, lat: 33.80, lng: -117.90, status: "active" }), st("bare", { seq: 3 })];
const settle = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => { mockRow.error = null; mockRow.data = null; mockState.stops = stops(); mockState.live = null; });

describe("classifyDepot", () => {
  const cases: Array<[string, number, number, string]> = [
    ["inside (Santa Ana)", 33.745, -117.867, "ready"],
    ["just inside north edge", 33.947636, -117.8, "ready"],
    ["just outside north edge", 33.947637, -117.8, "outside"],
    ["just inside south edge", 33.333992, -117.8, "ready"],
    ["just outside south edge", 33.333991, -117.8, "outside"],
    ["just inside west edge", 33.7, -118.147806, "ready"],
    ["just outside west edge", 33.7, -118.147807, "outside"],
    ["just inside east edge", 33.7, -117.412987, "ready"],
    ["just outside east edge", 33.7, -117.412986, "outside"],
    ["Los Angeles", 34.05, -118.25, "outside"],
    ["null", null as unknown as number, null as unknown as number, "unset"],
    ["NaN", NaN, -117.8, "unset"],
    ["0,0", 0, 0, "unset"],
    ["swapped lat/lng", -117.8, 33.7, "unset"],
    ["out of range", 95, -117.8, "unset"],
  ];
  it.each(cases)("%s -> %s", (_n, lat, lng, want) => { expect(classifyDepot(lat, lng)).toBe(want); });
});

describe("loadWashHq (real)", () => {
  it.each([
    ["inside", 33.745, -117.867, "ready"],
    ["Los Angeles", 34.05, -118.25, "outside"],
    ["just outside", 33.947637, -117.8, "outside"],
    ["null", null, null, "missing"],
    ["NaN", NaN, -117.8, "missing"],
    ["0,0", 0, 0, "missing"],
    ["swapped", -117.8, 33.7, "missing"],
  ])("%s -> %s", async (_n, lat, lng, want) => {
    mockRow.data = { lat, lng, address_line: "SYNTHETIC" };
    expect((await loadWashHq()).status).toBe(want);
  });
});

describe("manifest with the real loadWashHq", () => {
  const shown = (v: { queryByText: (q: RegExp) => unknown }) => v.queryByText(/Whole route ·/) !== null;
  it("inside depot: miles shown, no card", async () => {
    mockState.stops = [...stops(), st("next", { seq: 4, lat: 33.75, lng: -117.85 }), st("after", { seq: 5, lat: 33.72, lng: -117.83 })];
    mockRow.data = { lat: 33.745, lng: -117.867, address_line: "x" };
    const v = await render(<Manifest />);
    await settle();
    expect(shown(v)).toBe(true);
    expect(v.queryByTestId("washhq-address-missing")).toBeNull();
  });
  it.each([
    ["Los Angeles", 34.05, -118.25],
    ["just outside north", 33.947637, -117.8],
    ["just outside east", 33.7, -117.412986],
    ["0,0", 0, 0],
    ["NaN", NaN, -117.8],
    ["swapped", -117.8, 33.7],
    ["null", null, null],
  ])("%s depot: miles hidden, card shown, stops listed", async (_n, lat, lng) => {
    mockRow.data = { lat, lng, address_line: "x" };
    const v = await render(<Manifest />);
    await settle();
    expect(shown(v)).toBe(false);
    expect(v.getByTestId("washhq-address-missing")).toBeOnTheScreen();
    expect(v.getByTestId("route-miles-hidden")).toBeOnTheScreen();
    for (const id of ["done1", "act", "bare"]) expect(v.queryByTestId("stop-card-" + id)).toBeTruthy();
  });
  it("an excluded stop is address-only, with no ETA and no pin", async () => {
    mockRow.data = { lat: 33.745, lng: -117.867, address_line: "x" };
    mockState.stops = [
      ...stops(),
      st("la", { seq: 4, lat: 34.05, lng: -118.25, address: "1 Synthetic Los Angeles Ave" }),
    ];
    const v = await render(<Manifest />);
    await settle();
    expect(v.getByTestId("stop-card-la")).toBeOnTheScreen();
    expect(v.getAllByText("Outside service area - navigate by address").length).toBeGreaterThan(0);
    expect(v.queryByText(/ETA/)).toBeNull();
    expect(v.queryByTestId("pin-la")).toBeNull();
  });
  it("B-250: an outside depot gets its own card through the real loader", async () => {
    mockRow.data = { lat: 34.05, lng: -118.25, address_line: "x" };
    const v = await render(<Manifest />);
    await settle();
    expect(v.getByText("WashHQ is outside the service area")).toBeOnTheScreen();
    expect(v.queryByText("WashHQ isn't on the map yet")).toBeNull();
    expect(v.queryByText(/Whole route ·/)).toBeNull();
    expect(v.getByTestId("route-miles-hidden")).toBeOnTheScreen();
  });
  it.each([
    ["null", null],
    ["0,0", { lat: 0, lng: 0, address_line: "x" }],
  ])("%s shows the not-set card", async (_n, data) => {
    mockRow.data = data;
    const v = await render(<Manifest />);
    await settle();
    expect(v.getByText("WashHQ isn't on the map yet")).toBeOnTheScreen();
    expect(v.queryByText("WashHQ is outside the service area")).toBeNull();
    expect(v.queryByText(/Whole route ·/)).toBeNull();
  });
});

describe("stale or inconsistent depot values", () => {
  it("showMiles follows the plan's depot, so a plan without a depot hides miles", async () => {
    mockRow.data = { lat: 33.745, lng: -117.867, address_line: "x" };
    mockState.live = { lat: 32.72, lng: -117.16 };
    mockState.stops = [...stops(), st("next", { seq: 4, lat: 33.75, lng: -117.85 }), st("after", { seq: 5, lat: 33.72, lng: -117.83 })];
    const v = await render(<Manifest />);
    await settle();
    expect(v.queryByText(/Whole route ·/) !== null).toBe(true);
  });
});
