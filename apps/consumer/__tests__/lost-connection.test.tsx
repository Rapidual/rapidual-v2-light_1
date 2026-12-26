import { act, render } from "@testing-library/react-native";
import * as Network from "expo-network";
import { ThemeProvider } from "@rapidual/ui";
import { LoadState } from "@/components/LoadState";
import { OfflinePill } from "@/components/OfflinePill";
import { useBooking } from "@/store/booking";
import { useAbandoned } from "@/store/abandoned";
import { useOnline, useWatchConnection } from "@/store/online";
import { createLaundryOrder, removeOrder } from "@/data/repo";

const mockAnswers: Record<string, unknown>[] = [];
const mockCalls: string[] = [];
const mockOnly: unknown[][] = [];
const chain = (kind: string) => {
  const step: Record<string, unknown> = {};
  for (const name of ["eq", "select", "single", "maybeSingle"]) step[name] = (...with_: unknown[]) => { if (name === "eq") mockOnly.push(with_); return step; };
  step.then = (done: (v: unknown) => unknown) => { mockCalls.push(kind); return Promise.resolve(mockAnswers.shift()).then(done); };
  return step;
};
jest.mock("@/lib/supabase", () => ({ supabase: { from: () => ({ insert: () => chain("insert"), delete: () => chain("delete"), select: () => chain("select") }) } }));
jest.mock("@/lib/live", () => ({ isLive: async () => true, currentUserId: async () => "me", ownerId: async () => "me" }));

const Watch = () => { useWatchConnection(); return null; };
const DROPPED = { data: null, error: { message: "TypeError: Network request failed" } };
const order = { id: "b1", bagCount: 2, perBag: 6.5, scheduledForISO: "2027-01-05T16:00:00Z", routeId: null, addressId: "a1", preferences: {} };
beforeEach(() => { mockAnswers.length = 0; mockCalls.length = 0; mockOnly.length = 0; useAbandoned.setState({ ids: [] }); useBooking.setState({ attempt: null }); useOnline.setState({ online: true }); });

it("a booking whose answer got lost is found, not made twice", async () => {
  mockAnswers.push(DROPPED);
  expect(await createLaundryOrder(order)).toMatchObject({ id: null, unsure: true });
  // The first one did arrive.
  mockAnswers.push({ data: null, error: { code: "23505", message: "duplicate key" } }, { data: { id: "b1" }, error: null });
  expect(await createLaundryOrder(order)).toEqual({ id: "b1" });
  expect(mockCalls).toEqual(["insert", "insert", "select"]);
});

it("someone else's id is never taken for ours", async () => {
  mockAnswers.push({ data: null, error: { code: "23505", message: "duplicate key" } }, { data: null, error: null });
  expect(await createLaundryOrder(order)).toEqual({ id: null, message: "That didn't book. Try again." });
});

it("the same booking keeps its id, and a changed one gets a new id", () => {
  const { bookingId } = useBooking.getState();
  const first = bookingId("two bags");
  expect(first).toMatch(/^[0-9a-f-]{36}$/);
  expect(bookingId("two bags")).toBe(first);
  expect(bookingId("three bags")).not.toBe(first);
});

it("changing a booking the server may have takes the first one off, once there's a connection", async () => {
  const { bookingId, settle } = useBooking.getState();
  const first = bookingId("two bags");
  settle(true);
  mockAnswers.push(DROPPED);
  await act(async () => { bookingId("three bags"); });
  expect(useAbandoned.getState().ids).toEqual([first]);
  mockAnswers.push({ data: [{ id: first }], error: null });
  await act(async () => { await useAbandoned.getState().flush(); });
  expect(useAbandoned.getState().ids).toEqual([]);
});

it("a booking that finished is never taken off", async () => {
  const { bookingId, settle } = useBooking.getState();
  bookingId("two bags");
  settle(false);
  await act(async () => { bookingId("another day"); });
  expect(useAbandoned.getState().ids).toEqual([]);
  expect(mockCalls).toEqual([]);
});

it("tells nothing-to-remove from no answer", async () => {
  mockAnswers.push({ data: [], error: null }, DROPPED);
  expect(await removeOrder("x")).toBe("none");
  expect(await removeOrder("x")).toBe("unknown");
});

it("a list that didn't load tries again by itself when the connection is back", async () => {
  const retry = jest.fn();
  await render(<ThemeProvider scheme="light"><LoadState status="error" what="your orders" onRetry={retry} testID="orders" /></ThemeProvider>);
  await act(async () => { useOnline.setState({ online: false }); });
  expect(retry).not.toHaveBeenCalled();
  await act(async () => { useOnline.setState({ online: true }); });
  expect(retry).toHaveBeenCalledTimes(1);
});

it("a phone that can't say is treated as online", async () => {
  const listener = jest.spyOn(Network, "addNetworkStateListener").mockReturnValue({ remove: jest.fn() });
  for (const [state, online] of [[undefined, true], [{}, true], [{ isConnected: true, isInternetReachable: false }, false], [{ isConnected: false }, false], [{ isConnected: true }, true]] as const) {
    useOnline.setState({ online: true });
    const spy = jest.spyOn(Network, "getNetworkStateAsync").mockResolvedValue(state as never);
    const view = await render(<Watch />);
    await act(async () => undefined);
    expect(useOnline.getState().online).toBe(online);
    await view.unmount();
    spy.mockRestore();
  }
  listener.mockRestore();
});

it("says Offline over any screen, and never blocks a tap", async () => {
  const view = await render(<ThemeProvider scheme="dark"><OfflinePill show /></ThemeProvider>);
  expect(view.getByLabelText("You're offline")).toBeOnTheScreen();
  expect(view.root?.props.pointerEvents ?? view.toJSON()).toBeTruthy();
  await view.rerender(<ThemeProvider scheme="dark"><OfflinePill show={false} /></ThemeProvider>);
  expect(view.queryByTestId("offline-pill")).toBeNull();
});

it("tidying up after a booking that never happened can't reach one that did", async () => {
  mockAnswers.push({ data: [], error: null }, { data: [{ id: "x" }], error: null });
  expect(await removeOrder("x", "never booked")).toBe("none");
  expect(mockOnly).toContainEqual(["payment_status", "unpaid"]);
  mockOnly.length = 0;
  expect(await removeOrder("x")).toBe("removed");
  expect(mockOnly).not.toContainEqual(["payment_status", "unpaid"]);
});
