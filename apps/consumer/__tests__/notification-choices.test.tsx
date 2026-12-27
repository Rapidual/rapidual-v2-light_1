import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { useUpdatesOn } from "@/updates/data";
import { isMuted, MUTABLE_EVENTS } from "@rapidual/shared";
import { refreshDelight, forgetDelight } from "@/lib/delight";
import { useSession } from "@/store/session";

const mockDb = { row: null as { muted: string[] } | null, readFails: false, writeFails: false, writes: [] as string[][], delight: null as unknown };
const mockOpen = jest.fn(async () => undefined);
jest.mock("@/lib/supabase", () => ({
  supabase: { rpc: async (name: string) => ({ data: name === "order_updates" ? true : mockDb.delight, error: null, status: 200 }), from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => (mockDb.readFails ? { data: null, error: { message: "down" } } : { data: mockDb.row, error: null }) }) }),
    upsert: async (row: { muted: string[] }) => {
      if (mockDb.writeFails) return { error: { message: "down" } };
      mockDb.writes.push(row.muted); mockDb.row = { muted: row.muted };
      return { error: null };
    },
  }) },
}));
jest.mock("expo-router", () => ({ useFocusEffect: jest.fn(), useRouter: () => ({ back: jest.fn(), replace: jest.fn(), canGoBack: () => true }) }));
const mockStatus = jest.fn();
jest.mock("@/lib/push", () => ({ readPushStatus: async () => mockStatus(), enablePushFromUser: jest.fn(), disablePushFromUser: jest.fn() }));
jest.mock("@/data/repo", () => ({ fetchInbox: async () => [], markInboxRead: jest.fn() }));

import Notifications, { CHOICES } from "../app/notifications";

const on = (view: Awaited<ReturnType<typeof render>>, event: string) => view.getByTestId(`choice-${event}`).props.accessibilityState.checked as boolean;

beforeEach(() => {
  Object.assign(mockDb, { row: null, readFails: false, writeFails: false, writes: [], delight: null });
  forgetDelight();
  mockStatus.mockReturnValue({ kind: "permission", permission: "granted", registered: true, error: null });
  useSession.setState({ user: { id: "u1" } as never });
});

it("everything is on until someone turns it off", async () => {
  useUpdatesOn.setState({ on: true });
  const view = await render(<Notifications />);
  await waitFor(() => expect(view.getByTestId("notification-choices")).toBeTruthy());
  for (const c of CHOICES.filter((x) => !x.stage)) expect(on(view, c.events[0]!)).toBe(true);
  expect(view.queryByTestId("choice-shop.on_way")).toBeNull();
  expect(view.getByText("Charges and anything that needs you always come through. From 9 PM to 7 AM, anything that can wait does.")).toBeTruthy();
});

it("saves a change, and two quick ones both stick", async () => {
  mockDb.row = { muted: ["laundry.picked_up"] };
  const view = await render(<Notifications />);
  await waitFor(() => expect(on(view, "laundry.picked_up")).toBe(false));
  await act(async () => { fireEvent.press(view.getByTestId("choice-laundry.at_washhq")); fireEvent.press(view.getByTestId("choice-laundry.picked_up")); });
  await waitFor(() => expect(mockDb.row).toEqual({ muted: ["laundry.at_washhq"] }));
  expect(on(view, "laundry.at_washhq")).toBe(false);
  expect(on(view, "laundry.picked_up")).toBe(true);
});

it("one switch covers every update about a driver coming, once the server sends them", async () => {
  mockDb.delight = { stages: true };
  await refreshDelight();
  const view = await render(<Notifications />);
  await waitFor(() => expect(on(view, "laundry.driver_on_way")).toBe(true));
  await fireEvent.press(view.getByTestId("choice-laundry.driver_on_way"));
  await waitFor(() => expect(mockDb.row).toEqual({ muted: ["laundry.driver_on_way", "job.accepted", "job.on_way"] }));
  expect([...CHOICES.flatMap((c) => c.events)].sort()).toEqual([...MUTABLE_EVENTS].sort());
  await fireEvent.press(view.getByTestId("choice-laundry.driver_on_way"));
  await waitFor(() => expect(mockDb.row).toEqual({ muted: [] }));
  expect(view.getByText(/a driver at your door/)).toBeTruthy();
});

it("goes back and says so when it wasn't saved", async () => {
  mockDb.writeFails = true;
  const view = await render(<Notifications />);
  await waitFor(() => expect(view.getByTestId("notification-choices")).toBeTruthy());
  await fireEvent.press(view.getByTestId("choice-laundry.delivered"));
  await waitFor(() => expect(view.getByTestId("notification-choices-error")).toBeTruthy());
  expect(on(view, "laundry.delivered")).toBe(true);
});

it("never shows switches it couldn't read", async () => {
  mockDb.readFails = true;
  const view = await render(<Notifications />);
  await waitFor(() => expect(view.getByTestId("notification-choices-error")).toBeTruthy());
  expect(view.queryByTestId("choice-laundry.delivered")).toBeNull();
});

it("points to Settings when the phone blocks notifications", async () => {
  const { Linking } = jest.requireActual<typeof import("react-native")>("react-native");
  jest.spyOn(Linking, "openSettings").mockImplementation(mockOpen);
  mockStatus.mockReturnValue({ kind: "permission", permission: "denied", registered: false, error: null });
  const view = await render(<Notifications />);
  await waitFor(() => expect(view.getByTestId("notifications-open-settings")).toBeTruthy());
  await fireEvent.press(view.getByTestId("notifications-open-settings"));
  expect(mockOpen).toHaveBeenCalled();
});

it("a charge or a driver's offer can't be muted, whatever is saved", () => {
  const all = ["charge.failed", "driver.offer", "driver.stop_assigned", "laundry.delivered"];
  expect(all.map((e) => isMuted(e, all))).toEqual([false, false, false, true]);
  expect(isMuted("laundry.delivered", null)).toBe(false);
});
