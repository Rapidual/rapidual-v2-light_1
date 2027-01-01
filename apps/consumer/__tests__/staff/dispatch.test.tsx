import { fireEvent, render, within } from "@testing-library/react-native";
import type { StopRow } from "@rapidual/utils";

const mockAssign = jest.fn(async (): Promise<string | null> => null);
const mockFits = jest.fn(async (_id: string): Promise<{ driverId: string; online: boolean; stopsLeft: number; minutes: number | null }[] | undefined> => []);
jest.mock("@/partner/admin", () => ({ fetchFits: (id: string) => mockFits(id) }));
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));

import Dispatch from "../../app/(admin)/(tabs)/dispatch";
import { dispatchDays, stopTitle } from "@/staff/lib/dispatchBoard";
import { ocToday } from "@/staff/lib/ocDate";
import { addDays, dayLabel } from "@rapidual/shared";
import { useOps } from "@/staff/store/manifest";

const NOW = new Date("2026-12-08T20:00:00Z");
const stop = (id: string, over: Partial<StopRow> = {}): StopRow => ({
  id, serviceDate: "2026-12-08", seq: 1, kind: "laundry_pickup", status: "pending", assignedDriverId: null, acceptedAt: null, orderId: id, retailOrderId: null,
  customerName: "Casey Customer", address: "18 Willow", lat: null, lng: null, exception: null, scannedTags: [], ...over,
});
const DANA = { id: "d1", name: "Dana Driver", online: true };
const LEE = { id: "d2", name: "Lee Driver", online: false };
const show = async (stops: StopRow[], over = {}) => {
  useOps.setState({ ready: true, live: true, hydrating: false, error: null, roles: { driver: false, washhq: false, admin: true }, drivers: [DANA, LEE], world: { stops, bags: [] }, assignStop: mockAssign, hydrate: jest.fn(async () => undefined), ...over });
  return render(<Dispatch />);
};
beforeEach(() => { mockAssign.mockClear(); });

it("groups stops by day, in human dates, with what needs a driver first", () => {
  const days = dispatchDays([
    stop("later", { serviceDate: "2026-12-10" }), stop("mine", { assignedDriverId: "d1", seq: 1 }), stop("open", { seq: 2 }), stop("next", { serviceDate: "2026-12-09", assignedDriverId: "d1" }),
  ], NOW);
  expect(days.map((d) => [d.title, d.summary])).toEqual([
    ["Today · Tue, Dec 8", "2 stops · 1 needs a driver"], ["Tomorrow · Wed, Dec 9", "1 stop · all assigned"], ["Thu, Dec 10", "1 stop · 1 needs a driver"],
  ]);
  expect(days[0]!.stops.map((s) => s.id)).toEqual(["open", "mine"]);
});

it("titles a card with the customer or the store, never the driver", async () => {
  expect(stopTitle(stop("a"))).toBe("Casey Customer");
  expect(stopTitle(stop("a", { kind: "retail_store_pickup", partner: "Balboa Books" }))).toBe("Balboa Books");
  expect(stopTitle(stop("a", { customerName: " " }))).toBe("18 Willow");
  const view = await show([stop("s1", { serviceDate: ocToday(), assignedDriverId: "d1" })]);
  const card = within(view.getByTestId("dispatch-stop-s1"));
  expect(card.getByText("Casey Customer")).toBeOnTheScreen();
  expect(within(view.getByTestId("dispatch-driver-s1")).getByText("Dana Driver")).toBeOnTheScreen();
  expect(card.getByText("Online, not accepted yet")).toBeOnTheScreen();
});

it("assigns on the stop's own day, and says when it didn't save", async () => {
  const date = addDays(ocToday(), 2);
  const view = await show([stop("s1", { serviceDate: date, windowLabel: "2–6 PM" })]);
  expect(view.getByText(dayLabel(date))).toBeOnTheScreen();
  expect(view.getByText("2–6 PM · Laundry pickup")).toBeOnTheScreen();
  mockAssign.mockResolvedValueOnce("You're offline. That didn't save.");
  await fireEvent.press(view.getByLabelText("Assign Casey Customer to Lee Driver"));
  expect(mockAssign).toHaveBeenCalledWith("s1", "d2", date);
  expect(await view.findByTestId("dispatch-message")).toHaveTextContent("You're offline. That didn't save.");
});

it("changes a driver only after asking to, and never on a finished stop", async () => {
  const view = await show([stop("s1", { serviceDate: ocToday(), assignedDriverId: "d1" }), stop("s2", { serviceDate: ocToday(), assignedDriverId: "d1", status: "completed", customerName: "Nora" })]);
  expect(view.queryByLabelText(/^Assign /)).toBeNull();
  expect(view.queryByLabelText("Change the driver for Nora")).toBeNull();
  await fireEvent.press(view.getByLabelText("Change the driver for Casey Customer"));
  await fireEvent.press(view.getByLabelText("Assign Casey Customer to Lee Driver"));
  expect(mockAssign).toHaveBeenCalledWith("s1", "d2", ocToday());
});

it("offers a store order to the driver it adds the least time for, and says it all moves together", async () => {
  mockFits.mockResolvedValue([{ driverId: "d2", online: false, stopsLeft: 3, minutes: 6 }, { driverId: "d1", online: true, stopsLeft: 0, minutes: null }]);
  const view = await show([stop("s1", { serviceDate: ocToday(), kind: "retail_store_pickup", partner: "Paper & Bow", orderId: null, retailOrderId: "so1", shopOrderId: "so1" })]);
  expect(await view.findByText("Lee Driver, adds 6 min")).toBeOnTheScreen();
  expect(mockFits).toHaveBeenCalledWith("so1");
  expect(view.getByText("Dana Driver, location unknown")).toBeOnTheScreen();
  expect(view.getAllByLabelText(/^Assign /).map((n) => String(n.props.accessibilityLabel))[0]).toContain("Lee Driver");
  expect(view.getByText("All of this order goes with the driver you pick.")).toBeOnTheScreen();
});

it("still lets you assign a store order when nobody could be compared", async () => {
  mockFits.mockResolvedValue(undefined);
  const view = await show([stop("s1", { serviceDate: ocToday(), kind: "retail_dropoff", orderId: null, retailOrderId: "so1", shopOrderId: "so1" })]);
  await fireEvent.press(view.getByLabelText("Assign Casey Customer to Lee Driver"));
  expect(mockAssign).toHaveBeenCalledWith("s1", "d2", ocToday());
});

it("has a way forward when empty, loading, or broken", async () => {
  expect((await show([])).getByText("No stops in the next week")).toBeOnTheScreen();
  expect((await show([], { ready: false })).getByTestId("dispatch-loading")).toBeOnTheScreen();
  const broken = await show([], { error: "You're offline." });
  expect(broken.getByText("Try again")).toBeOnTheScreen();
  expect(broken.queryByTestId("dispatch-empty")).toBeNull();
});
