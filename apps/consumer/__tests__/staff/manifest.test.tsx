import { fireEvent, render, waitFor } from "@testing-library/react-native";
import type { DriverManifest } from "@rapidual/shared";

const mockStartBackgroundLocation = jest.fn(async (_routeIds: readonly string[]) => false);
const mockStopBackgroundLocation = jest.fn(async () => {});

const manifest: DriverManifest = {
  routeId: "oc-santaana-central",
  routeName: "Santa Ana Central",
  serviceDay: 3,
  driver: { name: "Marisol R.", vehicle: "Van 7C" },
  utilization: 0,
  stops: [
    {
      id: "stop-priya",
      seq: 2,
      kind: "laundry_pickup",
      customerName: "Priya S.",
      address: "612 N Flower St",
      lat: 33.74,
      lng: -117.84,
      status: "active",
      stopStatus: "pending",
      bagCount: 2,
    },
  ],
};

const mockOps = {
  manifest,
  world: {
    stops: [
      {
        assignedDriverId: "driver-1",
        serviceDate: "2099-01-01",
        status: "pending",
        routeId: "oc-santaana-central",
      },
    ],
    bags: [],
  },
  userId: "driver-1",
  hydrate: jest.fn(),
  acceptRoute: jest.fn(async () => null),
  live: false,
  error: null,
  roles: { driver: true, washhq: true, admin: true },
};

jest.mock("@/staff/store/manifest", () => ({
  useManifest: (select: (state: typeof mockOps) => unknown) => select(mockOps),
  useOps: (select: (state: typeof mockOps) => unknown) => select(mockOps),
}));

jest.mock("@/staff/lib/ocDate", () => ({ ocToday: () => "2099-01-01" }));

jest.mock("@/staff/lib/location", () => ({
  useDriverPosition: () => null,
  setActiveRoutes: () => undefined,
  setNextStop: () => undefined,
  startBackgroundLocation: (routeIds: readonly string[]) => mockStartBackgroundLocation(routeIds),
  stopBackgroundLocation: () => mockStopBackgroundLocation(),
}));

jest.mock("@/staff/lib/broadcast", () => ({ useDriverBroadcast: () => {} }));
jest.mock("@/staff/components/map/ManifestMap", () => ({ ManifestMap: () => null }));
jest.mock("@/staff/lib/optimize", () => ({
  planFullDay: () => ({
    distanceMiles: 4,
    feasible: true,
    peakLoad: 2,
    capacity: null,
    capacityBags: null,
    capacityParcels: null,
    fill: null,
    loadedLegRatio: 0.5,
    violations: [],
    sequence: manifest.stops,
  }),
  planRemaining: () => ({ durationMinutes: 20, distanceMiles: 2, violations: [] }),
}));
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));

import ManifestScreen from "../../app/(drive)/(tabs)/manifest";
import { DriverPresence } from "@/staff/components/DriverPresence";
import { useShift } from "@/staff/store/shift";

// The layout mounts DriverPresence beside every driver screen.
const Manifest = () => <><DriverPresence /><ManifestScreen /></>;
beforeEach(() => { useShift.setState({ status: "online", startedAt: "2099-01-01T17:00:00Z", busy: false, error: null }); });

describe("driver manifest", () => {
  it("lists today's stop", async () => {
    const view = await render(<Manifest />);
    expect(view.getByTestId("stop-card-stop-priya")).toBeOnTheScreen();
    expect(view.getByText("Priya S. · 612 N Flower St")).toBeOnTheScreen();
  });

  it("go online asks to share location, and stays offline without it", async () => {
    useShift.setState({ status: "offline", startedAt: null });
    const view = await render(<Manifest />);
    await fireEvent.press(view.getByTestId("go-live"));
    expect(mockStartBackgroundLocation).toHaveBeenCalledWith(["oc-santaana-central"]);
    await waitFor(() => expect(view.getByTestId("shift-error")).toBeOnTheScreen());
    expect(view.getByText("You're offline")).toBeOnTheScreen();
  });

  it("asks for one thing at a time: accept, then the next stop", async () => {
    const view = await render(<Manifest />);
    await fireEvent.press(view.getByTestId("accept-route-button"));
    expect(mockOps.acceptRoute).toHaveBeenCalled();
    expect(view.queryByTestId("next-stop")).toBeNull();
    const stop = manifest.stops[0]!;
    stop.acceptedAt = "2099-01-01T17:05:00Z";
    try {
      const after = await render(<Manifest />);
      expect(after.queryByTestId("accept-route")).toBeNull();
      expect(after.getByText("Start stop")).toBeOnTheScreen();
    } finally {
      stop.acceptedAt = null;
    }
  });
});
