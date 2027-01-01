import { render } from "@testing-library/react-native";
import type { DriverManifest, ManifestStop } from "@rapidual/shared";
import { planFullDay } from "@/staff/lib/optimize";

/**
 * SYNTHETIC TEST DATA — not real customers, addresses, or depot.
 * The drop-off is listed first in the manifest. The store pickup has no pin.
 * The drop sits inside Orange County, so the service-area check leaves it on the route.
 */

function stop(over: Partial<ManifestStop> & Pick<ManifestStop, "id" | "kind" | "seq">): ManifestStop {
  return {
    customerName: over.id,
    address: `${over.id} Synthetic St`,
    lat: 33.74,
    lng: -117.85,
    status: "upcoming",
    acceptedAt: "2099-01-01T16:00:00Z",
    ...over,
  };
}

const mockManifest: DriverManifest = {
  routeId: "synthetic-day",
  routeName: "Synthetic day",
  serviceDay: 3,
  driver: { name: "Synthetic Driver", vehicle: "Van" },
  utilization: 0,
  stops: [
    stop({
      id: "drop",
      seq: 1,
      kind: "retail_dropoff",
      customerName: "Synthetic Drop",
      address: "1 Synthetic Drop St",
      lat: 33.74,
      lng: -117.85,
      orderId: "ord-synth",
      parcelCount: 1,
      status: "upcoming",
      acceptedAt: "2099-01-01T16:00:00Z",
    }),
    stop({
      id: "store",
      seq: 2,
      kind: "retail_store_pickup",
      customerName: "Synthetic Store",
      address: "9 Synthetic Store St",
      lat: null,
      lng: null,
      orderId: "ord-synth",
      parcelCount: 1,
      partner: "Synth Retail",
      status: "active",
      acceptedAt: "2099-01-01T16:00:00Z",
    }),
  ],
};

const mockOps = {
  manifest: mockManifest,
  world: { stops: [], bags: [] },
  userId: "driver-1",
  hydrate: () => undefined,
  live: false,
  sample: false,
  setDesk: () => undefined,
  error: null,
  roles: { driver: true, washhq: true, admin: true },
};

jest.mock("@/staff/store/manifest", () => ({
  useManifest: (select: (state: typeof mockOps) => unknown) => select(mockOps),
  useOps: (select: (state: typeof mockOps) => unknown) => select(mockOps),
}));

jest.mock("@/staff/lib/location", () => ({
  useDriverPosition: () => null,
  setActiveRoutes: () => undefined,
  setNextStop: () => undefined,
  startBackgroundLocation: async () => false,
  stopBackgroundLocation: async () => undefined,
}));

jest.mock("@/staff/lib/broadcast", () => ({ useDriverBroadcast: () => {} }));
jest.mock("@/staff/components/map/ManifestMap", () => ({ ManifestMap: () => null }));
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));

import ManifestScreen from "../../app/(drive)/(tabs)/manifest";
import { DriverPresence } from "@/staff/components/DriverPresence";
import { useShift } from "@/staff/store/shift";

// The layout mounts DriverPresence beside every driver screen.
const Manifest = () => <><DriverPresence /><ManifestScreen /></>;
beforeEach(() => { useShift.setState({ status: "online", startedAt: "2099-01-01T17:00:00Z", busy: false, error: null }); });

describe("manifest stop order", () => {
  it("lists stops in the optimizer sequence, pickup before the unpinned drop's pair", async () => {
    const day = planFullDay(mockManifest);
    expect(day.capacity).toBeNull();
    expect(day.capacityBags).toBeNull();
    expect(day.capacityParcels).toBeNull();
    expect(day.violations).toEqual([]);
    expect(day.sequence).toHaveLength(mockManifest.stops.length);
    const planned = day.sequence.map((s) => s.id);
    const view = await render(<Manifest />);
    const cards = view.getAllByTestId(/^stop-card-/);
    const shown = cards.map((card) => String(card.props.testID).replace("stop-card-", ""));
    expect(shown).toEqual(planned);
    expect(shown.indexOf("store")).toBeLessThan(shown.indexOf("drop"));
    expect(view.getAllByText("Synthetic Store · 9 Synthetic Store St").length).toBeGreaterThan(0);
    expect(view.getAllByText("Synthetic Drop · 1 Synthetic Drop St").length).toBeGreaterThan(0);
  });
});
