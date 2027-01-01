import { render } from "@testing-library/react-native";
import type { DriverManifest, ManifestStop } from "@rapidual/shared";
import { planFullDay } from "@/staff/lib/optimize";

const mockState: { stops: ManifestStop[]; live: { lat: number; lng: number } | null; depot: unknown } = {
  stops: [],
  live: null,
  depot: { status: "missing" },
};

jest.mock("@/staff/store/manifest", () => {
  const read = () => ({
    manifest: { routeId: "r1", routeName: "R", serviceDay: 3, driver: { name: "D", vehicle: "V" }, utilization: 0, stops: mockState.stops },
    world: { stops: [], bags: [] },
    userId: "d1",
    hydrate: jest.fn(),
    live: false,
    sample: false,
    setDesk: jest.fn(),
    error: null,
    roles: { driver: true, washhq: true, admin: true },
  });
  return {
    useManifest: (sel: (s: unknown) => unknown) => sel(read()),
    useOps: (sel: (s: unknown) => unknown) => sel(read()),
  };
});
jest.mock("@/staff/lib/ocDate", () => {
  const actual = jest.requireActual("@/staff/lib/ocDate");
  return { ...actual, ocToday: () => "2099-01-01" };
});
jest.mock("@/staff/lib/location", () => ({
  useDriverPosition: () => mockState.live,
  setActiveRoutes: () => undefined,
  setNextStop: () => undefined,
  startBackgroundLocation: async () => false,
  stopBackgroundLocation: async () => undefined,
}));
jest.mock("@/staff/lib/broadcast", () => ({ useDriverBroadcast: () => undefined }));
jest.mock("@/staff/components/map/ManifestMap", () => ({ ManifestMap: () => null }));
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));
jest.mock("@/staff/data/depot", () => {
  const actual = jest.requireActual("@/staff/data/depot");
  return { ...actual, loadWashHq: async () => mockState.depot };
});

import ManifestScreen from "../../app/(drive)/(tabs)/manifest";
import { DriverPresence } from "@/staff/components/DriverPresence";
import { useShift } from "@/staff/store/shift";

// The layout mounts DriverPresence beside every driver screen.
const Manifest = () => <><DriverPresence /><ManifestScreen /></>;
beforeEach(() => { useShift.setState({ status: "online", startedAt: "2099-01-01T17:00:00Z", busy: false, error: null }); });

const OUT = "Outside service area - navigate by address";
const IN = { lat: 33.7, lng: -117.8 };
const IN2 = { lat: 33.65, lng: -117.9 };
const LA = { lat: 34.0522, lng: -118.2437 };
const LONG_BEACH = { lat: 33.7701, lng: -118.1937 };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function stop(id: string, over: Partial<ManifestStop> = {}): ManifestStop {
  return {
    id,
    seq: 1,
    kind: "laundry_pickup",
    customerName: "SYNTHETIC",
    address: `${id} St`,
    lat: null,
    lng: null,
    status: "upcoming",
    acceptedAt: "2099-01-01T16:00:00Z",
    ...over,
  };
}

function manifest(stops: ManifestStop[]): DriverManifest {
  return {
    routeId: "r1",
    routeName: "R",
    serviceDay: 3,
    driver: { name: "D", vehicle: "V" },
    utilization: 0,
    stops,
  };
}

beforeEach(() => {
  mockState.stops = [];
  mockState.live = null;
  mockState.depot = { status: "ready", point: { lat: 33.68, lng: -117.9, addressLine: "SYNTHETIC" } };
});

describe("excluded retail legs", () => {
  it("badges the inside leg of an order whose other leg is excluded and lists it first", async () => {
    mockState.stops = [
      stop("p", { ...IN, kind: "retail_store_pickup", orderId: "o1", parcelCount: 1 }),
      stop("d", { ...LA, kind: "retail_dropoff", orderId: "o1", parcelCount: 1, seq: 2 }),
      stop("x", { ...IN2, seq: 3 }),
    ];
    const view = await render(<Manifest />);
    await flush();
    const cards = view.getAllByTestId(/^stop-card-/).map((node) => String(node.props.testID).replace("stop-card-", ""));
    expect(cards).toEqual(["x", "p", "d"]);
    expect(view.getByTestId("stop-card-p").props.accessibilityLabel).toContain(OUT);
    expect(view.getByTestId("stop-card-d").props.accessibilityLabel).toContain(OUT);
    expect(view.queryByText("Next")).toBeNull();
  });

  it("does not show the outside note when only the GPS fix is outside", async () => {
    mockState.live = LONG_BEACH;
    mockState.stops = [stop("a", IN), stop("b", { ...IN2, seq: 2 })];
    const view = await render(<Manifest />);
    await flush();
    expect(view.queryByText(OUT)).toBeNull();
    expect(view.getByText(/Whole route ·/)).toBeOnTheScreen();
  });
});

describe("retail legs without an order id", () => {
  it("keeps the pickup and drop-off one order so the inside drop-off is not routed alone", () => {
    const day = planFullDay(
      manifest([
        stop("p", { ...LA, kind: "retail_store_pickup", parcelCount: 1 }),
        stop("d", { ...IN, kind: "retail_dropoff", parcelCount: 1, seq: 2 }),
      ]),
      { lat: 33.68, lng: -117.9 },
    );
    expect(day.sequence.map((stop) => stop.id)).not.toContain("d");
    expect(day.excluded?.map((stop) => stop.id).sort()).toEqual(["d", "p"]);
    expect(day.violations.some((violation) => violation.code === "negative_load")).toBe(false);
  });
});
