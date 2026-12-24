import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { progressSteps, remainingText, stepTimesFromBags, type LiveOrder } from "@/lib/liveOrder";
import type { ActivityItem } from "@/data/activityTypes";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]),
}));
const mockFetchLiveOrder = jest.fn();
jest.mock("@/data/repo", () => ({
  ...jest.requireActual("@/data/repo"),
  fetchLiveOrder: (id: string) => mockFetchLiveOrder(id),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { LiveOrderCard } = require("@/components/activity/LiveOrderCard");

const ID = "0b1e2f3a-1111-4222-8333-444455556666";
const item: ActivityItem = {
  id: ID, kind: "laundry", title: "Wash · Dry · Fold", subtitle: "", date: "", amount: 18,
  status: "in_progress", icon: "shirt", bags: 2, stage: "picked_up",
};

describe("Live order helpers", () => {
  it("times a stage by the last bag to reach it", () => {
    const t = stepTimesFromBags("2026-12-13T09:00:00Z", [
      { bag_events: [{ to_status: "picked_up", created_at: "2026-12-13T10:00:00Z" }, { to_status: "at_washhq", created_at: "2026-12-13T10:40:00Z" }] },
      { bag_events: [{ to_status: "picked_up", created_at: "2026-12-13T10:05:00Z" }] },
    ]);
    expect(t.scheduled).toBe("2026-12-13T09:00:00Z");
    expect(t.picked_up).toBe("2026-12-13T10:05:00Z");
    // Only one of two bags is at WashHQ, so the order isn't yet.
    expect(t.at_washhq).toBeUndefined();
  });

  it("marks steps done, current and still to come", () => {
    const steps = progressSteps("washing", { scheduled: "a", washing: "b", delivered: "c" });
    expect(steps[0]).toMatchObject({ label: "Order placed", state: "done", at: "a" });
    expect(steps.find((s) => s.stage === "washing")).toMatchObject({ state: "current", at: "b" });
    // A time for a step not reached yet is never shown.
    expect(steps.find((s) => s.stage === "delivered")).toMatchObject({ state: "todo", at: null });
  });

  it("shows time left only while a driver with an ETA is on the way", () => {
    expect(remainingText("driver_enroute_delivery", { name: "A", etaMinutes: 15 })).toBe("15 min away");
    expect(remainingText("washing", { name: "A", etaMinutes: 15 })).toBeNull();
    expect(remainingText("driver_enroute_pickup", null)).toBeNull();
  });
});

describe("Live order card on Activity", () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockFetchLiveOrder.mockReset();
  });

  it("shows the feed's stage until the record loads, with no made-up driver", async () => {
    mockFetchLiveOrder.mockResolvedValue(null);
    const view = await render(<LiveOrderCard item={item} />);
    expect(view.getByText("Laundry Pickup")).toBeOnTheScreen();
    expect(view.getAllByText("Picked up").length).toBeGreaterThan(0);
    expect(view.getByText("2 bags")).toBeOnTheScreen();
    expect(view.queryByText(/Driver:/)).toBeNull();
  });

  it("fills in driver, address and ETA from the order", async () => {
    const live: LiveOrder = {
      id: ID, stage: "driver_enroute_delivery", bags: 2, scheduledFor: null,
      address: "12 Elm St, Irvine", driver: { name: "Marisol R.", vehicle: "Van 7C", etaMinutes: 12 },
      stepTimes: {},
    };
    mockFetchLiveOrder.mockResolvedValue(live);
    const view = await render(<LiveOrderCard item={item} />);
    await waitFor(() => expect(view.getByText("Driver: Marisol R. · Van 7C")).toBeOnTheScreen());
    expect(view.getByText("12 Elm St, Irvine")).toBeOnTheScreen();
    expect(view.getByText("12 min away")).toBeOnTheScreen();
  });

  it("Track, Report and Bag tags open their screens", async () => {
    mockFetchLiveOrder.mockResolvedValue(null);
    const view = await render(<LiveOrderCard item={item} />);
    await fireEvent.press(view.getByText("Track"));
    await fireEvent.press(view.getByText("Report"));
    await fireEvent.press(view.getByText("Bag tags"));
    expect(mockPush.mock.calls.map((c) => c[0])).toEqual([`/track?id=${ID}`, `/report/${ID}`, `/bag-tags/${ID}`]);
  });
});
