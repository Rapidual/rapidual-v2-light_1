import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { BagRow, DispatchWorld, StopRow } from "@rapidual/utils";

jest.mock("@/lib/supabase", () => ({ supabase: {} }));
jest.mock("@/staff/lib/ocDate", () => ({ ocToday: () => "2026-12-28", ocWeekday: () => "Monday" }));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }) }));
jest.mock("@/staff/components/PendingNotice", () => ({ PendingNotice: () => null }));
let mockScan: (code: string) => void = () => undefined;
jest.mock("@/staff/components/BagScanner", () => ({ BagScanner: ({ onScan }: { onScan: (c: string) => void }) => { mockScan = onScan; return null; } }));
const mockLoad = jest.fn();
const mockOps = { world: { stops: [], bags: [] } as DispatchWorld, userId: "d1", loadBag: mockLoad };
jest.mock("@/staff/store/manifest", () => ({ useOps: Object.assign((pick: (s: typeof mockOps) => unknown) => pick(mockOps), { getState: () => mockOps }) }));

import LoadCar from "../../app/(drive)/load";
import { LoadCard, loadingToday } from "@/staff/components/LoadCard";
import { findLoad, LOAD_FIRST, refuseScan, unloaded, whoseBag, withPending } from "@/staff/lib/outbox";

const stop = (n: number, over: Partial<StopRow> = {}): StopRow => ({ id: `s${n}`, serviceDate: "2026-12-28", seq: n, kind: "laundry_return", status: "pending", assignedDriverId: "d1", orderId: `o${n}`, retailOrderId: null, customerName: `Person ${n}`, address: `${n} Test St`, lat: null, lng: null, exception: null, scannedTags: [], loadedTags: [], ...over });
const bag = (order: number, n: number, custody: BagRow["custody"] = "ready"): BagRow => ({ id: `b${order}${n}`, orderId: `o${order}`, tagId: `RPL-0000000${order}-B${n}`, seq: n, custody });
const world = (over: Partial<DispatchWorld> = {}): DispatchWorld => ({ stops: [stop(1), stop(2)], bags: [bag(1, 1), bag(1, 2), bag(2, 1)], ...over });
beforeEach(() => { jest.clearAllMocks(); mockOps.world = world(); });

describe("two customers' bags can't trade places", () => {
  it("a wrong bag at the door says whose it is", () => {
    expect(whoseBag(world(), "s1", "RPL-00000002-B1")).toBe("Wrong bag. This one is Person 2's, 2 Test St.");
    expect(whoseBag(world({ stops: [stop(1)] }), "s1", "rpl-00000002-b1")).toBe("Wrong bag. This one isn't on your route.");
    expect(whoseBag(world(), "s1", "RPL-00000001-B1")).toBeNull();
    // One this phone doesn't know goes to the server to answer.
    expect(whoseBag(world(), "s1", "RPL-99999999-B1")).toBeNull();
  });
  it("with no signal, a door still can't be scanned before its bags are loaded", () => {
    expect(refuseScan(world(), "s1", "RPL-00000001-B1")).toBe(LOAD_FIRST);
    const loaded = withPending(world(), [{ type: "load", stopId: "s1", tag: "RPL-00000001-B1" }, { type: "load", stopId: "s1", tag: "rpl-00000001-b1" }, { type: "load", stopId: "s1", tag: "RPL-00000001-B2" }]);
    expect(loaded.stops[0]?.loadedTags).toHaveLength(2);
    expect(refuseScan(loaded, "s1", "RPL-00000001-B1")).toBeNull();
  });
  it("a bag that isn't clean, or isn't on the route, stays at WashHQ", () => {
    expect(findLoad(world({ bags: [bag(1, 1, "washing")] }), "RPL-00000001-B1")).toEqual({ problem: "That bag isn't clean yet. Ask WashHQ." });
    expect(findLoad(world({ stops: [stop(2)] }), "RPL-00000001-B1")).toEqual({ problem: "That bag isn't on your route. Leave it at WashHQ." });
  });
  it("asks for nothing when the check is off, or the stop isn't a return", () => {
    const off = stop(1, { loadedTags: undefined });
    expect(unloaded(off, [bag(1, 1)])).toEqual([]);
    expect(refuseScan(world({ stops: [off] }), "s1", "RPL-00000001-B1")).toBeNull();
    expect(unloaded(stop(1, { kind: "laundry_pickup" }), [bag(1, 1)])).toEqual([]);
    expect(loadingToday(world({ stops: [off] }), "d1", "2026-12-28")).toEqual([]);
  });
});

describe("loading the car", () => {
  it("says how many bags wait, until there are none", async () => {
    const { unmount } = await render(<LoadCard />);
    expect(screen.getByTestId("load-card")).toHaveTextContent(/3 clean bags to load/);
    await fireEvent.press(screen.getByTestId("load-open"));
    expect(mockPush).toHaveBeenCalledWith("/(drive)/load");
    await unmount();
    mockOps.world = world({ stops: [stop(1, { loadedTags: ["RPL-00000001-B1", "RPL-00000001-B2"] })] });
    await render(<LoadCard />);
    expect(screen.queryByTestId("load-card")).toBeNull();
  });
  it("each scan says whose it is and what's left, and a refusal says why", async () => {
    await render(<LoadCar />);
    mockLoad.mockImplementationOnce(async () => { mockOps.world = world({ stops: [stop(1, { loadedTags: ["RPL-00000001-B1"] }), stop(2)] }); return { problem: null, stopId: "s1" }; });
    await act(async () => { mockScan("RPL-00000001-B1"); });
    expect(screen.getByTestId("load-notice")).toHaveTextContent(/Person 1, 1 of 2 in the car/);
    mockLoad.mockResolvedValueOnce({ problem: "That bag isn't on your route. Leave it at WashHQ.", stopId: null });
    await act(async () => { mockScan("RPL-00000009-B1"); });
    expect(screen.getByTestId("load-notice")).toHaveTextContent(/That bag isn't on your route\. Leave it at WashHQ\./);
  });
});
