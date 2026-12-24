import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { trackDriver, trackedOrderFromRow, trackHeadline, type TrackedOrder } from "@/data/track";
import type { DriverLocationPayload } from "@rapidual/shared";

const ID = "a1111111-1111-4111-8111-111111111111";
const mockTracked = jest.fn();
const mockUpload = jest.fn();
jest.mock("@/hooks/useTrackedOrder", () => ({ useTrackedOrder: () => mockTracked() }));
jest.mock("@/hooks/useBagTags", () => ({ useBagTags: () => ({ status: "ready", tags: [], refresh: jest.fn() }) }));
jest.mock("@/hooks/useCountedCharge", () => ({ useCountedCharge: () => null }));
jest.mock("@/hooks/useChargeAttention", () => ({
  useChargeAttention: () => ({ load: "ready", charge: null, busy: false, message: null, toast: null, notice: null, refresh: jest.fn(), onVerify: jest.fn(), onUpdateCard: jest.fn() }),
}));
jest.mock("@/lib/photos", () => ({ pickCustodyPhoto: async () => "file:///bag.jpg", uploadCustodyPhoto: () => mockUpload() }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({ id: "a1111111-1111-4111-8111-111111111111" }),
}));

import Track from "../app/track";
import { pinNow } from "../test/pinNow";

pinNow("2026-12-23T18:00:00Z");

// Wednesday, Dec 23, 2026, 10 AM Pacific.
const NOW = new Date("2026-12-23T18:00:00Z");
const row = (over: Record<string, unknown> = {}) => ({
  id: ID, route_id: "r1", stage: "scheduled", bag_count: 2, scheduled_for: "2026-12-23T19:00:00Z", created_at: "2026-12-22T19:00:00Z",
  driver: { id: "d1", name: "Maya Ortiz", vehicle: "Route car", lat: 0, lng: 0, etaMinutes: 0 },
  addresses: { line1: "100 Test Street", lat: 33.6, lng: -117.8 },
  stops: [
    { kind: "laundry_pickup", status: "pending", service_date: "2026-12-23", assigned_driver_id: "d1", completed_at: null },
    { kind: "laundry_return", status: "pending", service_date: "2026-12-24", assigned_driver_id: null, completed_at: null },
  ],
  bags: [{ id: "b1", bag_events: [{ to_status: "picked_up", created_at: "2026-12-23T19:30:00Z" }] }],
  ...over,
});
const order = (over: Record<string, unknown> = {}) => trackedOrderFromRow(row(over), []) as TrackedOrder;
const fix = (over: Partial<DriverLocationPayload> = {}): DriverLocationPayload => ({ lat: 33.61, lng: -117.81, gps: true, nextOrderId: ID, etaMinutes: 9, ...over });

describe("the big line", () => {
  it("shows minutes only when the driver is headed to this order", () => {
    const going = order({ stage: "driver_enroute_pickup" });
    expect(trackHeadline(going, fix(), NOW)).toEqual({ label: "Arriving in about", value: "9 min", detail: "Around 10:09 AM", live: true });
    expect(trackHeadline(going, fix({ nextOrderId: "someone-else", etaMinutes: 4 }), NOW)).toEqual({
      label: "Driver on the way", value: "11 AM–2 PM", detail: "Your driver has another stop first.", live: true,
    });
    expect(trackHeadline(going, fix({ etaMinutes: null }), NOW)).toMatchObject({ value: "11 AM–2 PM", detail: "Your driver is headed to you now." });
    expect(trackHeadline(going, null, NOW)).toMatchObject({ value: "11 AM–2 PM", live: false });
    expect(trackHeadline(going, fix({ etaMinutes: 1 }), NOW)).toMatchObject({ label: "Your driver is", value: "Arriving now", detail: null });
  });

  it("shows the booked window before pickup, and says so when it has passed", () => {
    expect(trackHeadline(order(), null, NOW)).toMatchObject({ label: "Pickup", value: "Today", detail: "11 AM–2 PM" });
    expect(trackHeadline(order(), null, new Date("2026-12-22T18:00:00Z"))).toMatchObject({ value: "Tomorrow" });
    expect(trackHeadline(order(), null, new Date("2026-12-23T22:30:00Z"))).toMatchObject({ value: "Running late", detail: "Your window was Wed, Dec 23, 11 AM–2 PM." });
  });

  it("shows the return day dispatch set, never one in the past", () => {
    expect(trackHeadline(order({ stage: "washing" }), null, NOW)).toMatchObject({ label: "Back", value: "Tomorrow" });
    expect(trackHeadline(order({ stage: "washing" }), null, new Date("2026-12-26T18:00:00Z"))).toMatchObject({ label: "Right now", value: "Washing", detail: "Expected back Thu, Dec 24. It's running late." });
    expect(trackHeadline(order({ stage: "washing", stops: [] }), null, NOW)).toMatchObject({ label: "Right now", value: "Washing", detail: null });
  });

  it("shows when the driver finished the drop-off", () => {
    const stops = [{ kind: "laundry_return", status: "completed", service_date: "2026-12-23", assigned_driver_id: "d1", completed_at: "2026-12-23T17:05:00Z" }];
    expect(trackHeadline(order({ stage: "delivered", stops }), null, NOW)).toMatchObject({ label: "Delivered", value: "Today, 9:05 AM" });
  });
});

describe("the driver", () => {
  it("is named only for the leg they are assigned to", () => {
    expect(trackDriver(order())).toMatchObject({ title: "Maya", detail: "Picking up your bags" });
    expect(trackDriver(order({ stage: "washing" }))).toMatchObject({ title: "Assigning your driver", assigned: false });
    const other = [{ kind: "laundry_return", status: "pending", service_date: "2026-12-24", assigned_driver_id: "d2", completed_at: null }];
    expect(trackDriver(order({ stage: "driver_enroute_delivery", stops: other }))?.title).toBe("Your driver");
    expect(trackDriver(order({ stage: "delivered" }))).toBeNull();
  });

  it("is being assigned until dispatch assigns one, and never a placeholder", () => {
    const open = [{ kind: "laundry_pickup", status: "pending", service_date: "2026-12-23", assigned_driver_id: null, completed_at: null }];
    expect(trackDriver(order({ driver: null, stops: open }))?.title).toBe("Assigning your driver");
    expect(trackDriver(order({ driver: { id: "d1", name: "Your driver", vehicle: "Route car" } }))?.title).toBe("Your driver");
  });
});

describe("Track screen", () => {
  const show = (state: Record<string, unknown>) => {
    mockTracked.mockReturnValue({ live: null, refresh: jest.fn(async () => {}), order: null, ...state });
    return render(<Track />);
  };

  it("has loading, empty, and error states", async () => {
    expect((await show({ status: "loading" })).getByTestId("track-loading")).toBeOnTheScreen();
    expect((await show({ status: "missing" })).getByTestId("track-empty")).toBeOnTheScreen();
    const refresh = jest.fn(async () => {});
    const failed = await show({ status: "error", refresh });
    await fireEvent.press(failed.getByTestId("track-retry"));
    expect(refresh).toHaveBeenCalled();
  });

  it("puts the driver on the map only with a live fix", async () => {
    const going = order({ stage: "driver_enroute_pickup" });
    expect((await show({ status: "ready", order: going })).queryByTestId("track-map")).toBeNull();
    const view = await show({ status: "ready", order: going, live: fix() });
    expect(view.getByTestId("track-map")).toBeOnTheScreen();
    expect(view.getByText("9 min")).toBeOnTheScreen();
    expect(view.getByText("Maya")).toBeOnTheScreen();
    expect(view.queryByText("Route car")).toBeNull();
  });

  it("shows no Folding step, because nothing records one", async () => {
    const view = await show({ status: "ready", order: order({ stage: "washing" }) });
    expect(view.getAllByText("Washing").length).toBeGreaterThan(0);
    expect(view.queryByText("Folding")).toBeNull();
  });

  it("says when a photo was not saved", async () => {
    mockUpload.mockResolvedValue(false);
    const view = await show({ status: "ready", order: order({ stage: "picked_up" }) });
    await fireEvent.press(view.getByTestId("track-add-photo"));
    await waitFor(() => expect(view.getByText("That photo wasn't saved. Try again.")).toBeOnTheScreen());
  });
});
