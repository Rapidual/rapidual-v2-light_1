import { PanResponder, StyleSheet } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import { gateFor, homeOf, launchMode, mayUse, modeOf, modesFor, NO_ROLES, type Roles } from "@/lib/modes";
import { NEED_LOCATION, useShift } from "@/staff/store/shift";
import { palette, ThemeProvider } from "@rapidual/ui";
import { createSwipe, SWIPE_COMMIT, swipeProgress } from "@/staff/components/SwipeToConfirm";
import { intakeStep } from "@/staff/components/IntakeOrder";
import { ordersInPlant } from "../../app/(washhq)/(tabs)/washhq";
import { submitBagCount } from "@/staff/data/ops";
import { supabase } from "@/lib/supabase";
import type { BagRow } from "@rapidual/utils";

const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn() }),
  Stack: Object.assign(() => null, { Screen: () => null }),
}));
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));
const mockStart = jest.fn(async () => true);
const mockStop = jest.fn(async () => {});
jest.mock("@/staff/lib/location", () => ({ startBackgroundLocation: () => mockStart(), stopBackgroundLocation: () => mockStop() }));
const mockShifts = {
  readShift: jest.fn(), startShift: jest.fn(), endShift: jest.fn(async (): Promise<string | null> => null),
};
jest.mock("@/staff/data/shifts", () => ({
  readShift: () => mockShifts.readShift(), startShift: () => mockShifts.startShift(), endShift: () => mockShifts.endShift(), onlineDriverIds: async () => [],
}));

import AdminLayout from "../../app/(admin)/_layout";
import DriveLayout from "../../app/(drive)/_layout";
import { STUCK_MS } from "@/staff/components/StaffShell";
import { useRoles } from "@/store/roles";
import { useOps } from "@/staff/store/manifest";
import { saveShift } from "@/staff/lib/savedRoute";

const DRIVER: Roles = { driver: true, washhq: false, admin: false };
const WASH: Roles = { driver: false, washhq: true, admin: false };
const ADMIN: Roles = { driver: false, washhq: false, admin: true };
const NONE = NO_ROLES;

beforeEach(() => {
  jest.clearAllMocks();
  useShift.getState().reset();
  mockStart.mockResolvedValue(true);
});

describe("going online", () => {
  const started = "2026-12-23T17:00:00Z";

  it("is online only once the server has the shift", async () => {
    mockShifts.startShift.mockResolvedValue({ ok: true, startedAt: started });
    await useShift.getState().goOnline(["r1"]);
    expect(useShift.getState()).toMatchObject({ status: "online", startedAt: started, error: null });
  });

  it("stays offline without location, and never starts a shift", async () => {
    mockStart.mockResolvedValue(false);
    await useShift.getState().goOnline(["r1"]);
    expect(useShift.getState()).toMatchObject({ status: "unknown", error: NEED_LOCATION });
    expect(mockShifts.startShift).not.toHaveBeenCalled();
  });

  it("stops sharing when the server refuses", async () => {
    mockShifts.startShift.mockResolvedValue({ ok: false, message: "Only a driver can go online" });
    await useShift.getState().goOnline(["r1"]);
    expect(useShift.getState().status).not.toBe("online");
    expect(mockStop).toHaveBeenCalled();
  });

  it("stops sharing at once going offline, and says if dispatch wasn't told", async () => {
    useShift.setState({ status: "online", startedAt: started });
    mockShifts.endShift.mockResolvedValueOnce("You're offline.");
    expect(await useShift.getState().goOffline()).toBe(false);
    expect(mockStop).toHaveBeenCalled();
    expect(useShift.getState().status).toBe("online");
    expect(useShift.getState().error).toMatch(/dispatch still shows you online/);
    expect(await useShift.getState().goOffline()).toBe(true);
    expect(useShift.getState().status).toBe("offline");
  });

  it("picks up a shift that was open when the app closed", async () => {
    mockShifts.readShift.mockResolvedValue({ ok: true, startedAt: started });
    await useShift.getState().load("d1", ["r1"]);
    expect(mockStart).toHaveBeenCalled();
    expect(useShift.getState()).toMatchObject({ status: "online", startedAt: started });
  });

  it("does not guess when the server can't be reached", async () => {
    await saveShift("", null);
    mockShifts.readShift.mockResolvedValue({ ok: false, message: "You're offline." });
    await useShift.getState().load("d1", []);
    expect(useShift.getState()).toMatchObject({ status: "unknown", error: "You're offline." });
  });

  it("reopened in a garage, a shift that was open still is, and only for that driver", async () => {
    await saveShift("d1", "2026-10-06T16:00:00Z");
    mockShifts.readShift.mockResolvedValue({ ok: false, message: "You're offline." });
    await useShift.getState().load("d2", []);
    expect(useShift.getState().status).toBe("unknown");
    await useShift.getState().load("d1", []);
    expect(useShift.getState()).toMatchObject({ status: "online", startedAt: "2026-10-06T16:00:00Z", error: null });
    await saveShift("", null);
  });
});

describe("one app, and each mode opens only for its job", () => {
  beforeEach(() => { useOps.setState({ hydrate: jest.fn(async () => undefined) }); useRoles.getState().reset(); });

  it("everyone is a customer, and other modes come from the server's roles", () => {
    const names = (r: Roles) => modesFor(r).map((m) => m.mode);
    expect(names(NONE)).toEqual(["customer"]);
    expect(names(DRIVER)).toEqual(["customer", "driver"]);
    expect(names(WASH)).toEqual(["customer", "washhq"]);
    expect(names(ADMIN)).toEqual(["customer", "driver", "washhq", "admin"]);
    expect(mayUse("admin", DRIVER)).toBe(false);
  });

  it("each mode has its own screens and home", () => {
    expect((["customer", "driver", "washhq", "admin"] as const).map(homeOf)).toEqual(["/(tabs)", "/(drive)/manifest", "/(washhq)/washhq", "/(admin)/dispatch"]);
    expect(modeOf(["(drive)", "stop", "[id]"])).toBe("driver");
    expect(modeOf(["(washhq)", "washhq", "[orderId]"])).toBe("washhq");
    expect(modeOf(["track"])).toBe("customer");
    expect(modeOf([])).toBe("customer");
  });

  it("reopens in the last mode only while the account still has that job", () => {
    expect(launchMode("driver", DRIVER)).toBe("driver");
    expect(launchMode("driver", NONE)).toBe("customer");
    expect(launchMode(null, DRIVER)).toBe("customer");
  });

  it("sends an old link for a job they don't have straight home, and never shows the refusal", async () => {
    useOps.setState({ ready: true, live: true, hydrating: false, roles: DRIVER });
    useRoles.setState({ lastMode: "driver" });
    const view = await render(<AdminLayout />);
    expect(mockReplace).toHaveBeenCalledWith("/(drive)/manifest");
    expect(view.queryByText("This account isn't an admin")).toBeNull();
    expect(view.getByLabelText("Loading")).toBeOnTheScreen();
  });

  it("explains only if they are somehow still there", async () => {
    useOps.setState({ ready: true, live: true, hydrating: false, roles: NONE });
    const view = await render(<AdminLayout />);
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
    expect(await view.findByText("This account isn't an admin", {}, { timeout: STUCK_MS + 1500 })).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("gate-customer"));
    expect(mockReplace).toHaveBeenLastCalledWith("/(tabs)");
  });

  it("opens for the job, and remembers it for next time", async () => {
    useOps.setState({ ready: true, live: true, hydrating: false, roles: DRIVER });
    const view = await render(<DriveLayout />);
    expect(view.queryByTestId(/^gate-/)).toBeNull();
    expect(useRoles.getState().lastMode).toBe("driver");
  });

  it("waits, then says when it can't reach the server", () => {
    expect(gateFor("driver", { ready: true, live: false, hydrating: true, roles: NONE })).toBe("loading");
    expect(gateFor("driver", { ready: true, live: false, hydrating: false, roles: NONE })).toBe("offline");
  });
});

describe("swipe to confirm", () => {
  it("needs most of the track", () => {
    // 320 wide, less the knob and padding, is 256 of travel.
    expect(swipeProgress(-20, 320)).toBe(0);
    expect(swipeProgress(128, 320)).toBe(0.5);
    expect(swipeProgress(900, 320)).toBe(1);
    expect(swipeProgress(100, 0)).toBe(0);
  });

  it("fires past the commit point, once per swipe, and never while busy", () => {
    jest.useFakeTimers();
    const create = jest.spyOn(PanResponder, "create");
    const onConfirm = jest.fn();
    const swipe = createSwipe();
    const config = create.mock.calls[0]![0];
    const release = (dx: number) => config.onPanResponderRelease!({} as never, { dx } as never);
    swipe.update({ width: 320, off: false, onConfirm });
    release(256 * (SWIPE_COMMIT - 0.05));
    expect(onConfirm).not.toHaveBeenCalled();
    release(256 * (SWIPE_COMMIT + 0.05));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    // Again, before the screen has said it's busy.
    release(256);
    expect(config.onStartShouldSetPanResponder!({} as never, {} as never)).toBe(false);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    swipe.update({ width: 320, off: true, onConfirm });
    release(256);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    // It finished, or a check said no. The knob goes back and works again.
    swipe.update({ width: 320, off: false, onConfirm });
    jest.advanceTimersByTime(1600);
    release(256);
    expect(onConfirm).toHaveBeenCalledTimes(2);
    create.mockRestore();
    jest.clearAllTimers();
    jest.useRealTimers();
  });
});

describe("intake", () => {
  const bag = (orderId: string, seq: number, custody: BagRow["custody"]): BagRow => ({ id: `${orderId}${seq}`, orderId, seq, custody, tagId: `RPL-${orderId}-B${seq}` });

  it("follows the slowest bag", () => {
    expect(intakeStep([bag("a", 1, "at_washhq"), bag("a", 2, "picked_up")])).toBe("scan");
    expect(intakeStep([bag("a", 1, "at_washhq"), bag("a", 2, "at_washhq")])).toBe("count");
    expect(intakeStep([bag("a", 1, "counted")])).toBe("wash");
    expect(intakeStep([bag("a", 1, "washing")])).toBe("ready");
    expect(intakeStep([bag("a", 1, "ready")])).toBe("waiting");
  });

  it("lists orders by what needs doing, without bags still at the customer's", () => {
    const list = ordersInPlant([bag("wash", 1, "counted"), bag("home", 1, "tagged"), bag("bill", 1, "at_washhq"), bag("gone", 1, "delivered")]);
    expect(list.map((o) => o.orderId)).toEqual(["bill", "wash"]);
  });
});

describe("recording a count", () => {
  const invoke = jest.fn();
  beforeEach(() => { Object.assign(supabase, { functions: { invoke } }); });

  it("counts as saved only when the server says so", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    expect(await submitBagCount("o", 3)).toEqual({ status: "charged", message: null });
  });

  it.each([
    ["the connection dropped", { data: null, error: { name: "FunctionsFetchError", message: "Failed to send" } }],
    ["the function is missing", { data: null, error: { name: "FunctionsHttpError", context: new Response("{}", { status: 404 }) } }],
    ["the server broke partway", { data: null, error: { name: "FunctionsHttpError", context: new Response(JSON.stringify({ ok: false, message: "Error" }), { status: 500 }) } }],
    ["the reply is empty", { data: null, error: null }],
  ])("is not confirmed, and makes no claim about the card, when %s", async (_why, reply) => {
    invoke.mockResolvedValue(reply);
    const result = await submitBagCount("o", 3);
    expect(result.status).toBe("not_saved");
    expect(result.message).toMatch(/^We couldn't confirm the count or the charge\./);
  });

  it("says nothing was charged only when the server has no Stripe key", async () => {
    invoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", context: new Response(JSON.stringify({ ok: false, code: "not_configured" }), { status: 503 }) } });
    expect((await submitBagCount("o", 3)).message).toBe("The count was not saved. Payments aren't set up, so nothing was charged.");
  });

  it("repeats the server's reason for a refusal without adding to it", async () => {
    const message = "Already charged for 2 bags. Refund that payment in Stripe before recounting.";
    invoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", context: new Response(JSON.stringify({ ok: false, message }), { status: 409 }) } });
    expect(await submitBagCount("o", 3)).toEqual({ status: "not_saved", message: `The count was not saved. ${message}` });
  });

  it("is not saved when the request throws", async () => {
    invoke.mockRejectedValue(new Error("network"));
    expect((await submitBagCount("o", 3)).status).toBe("not_saved");
  });

  it("is saved when only the card failed", async () => {
    invoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", context: new Response(JSON.stringify({ ok: false, code: "payment_needed", countSaved: true, message: "Card declined" }), { status: 402 }) } });
    expect(await submitBagCount("o", 3)).toEqual({ status: "payment_needed", message: "Card declined" });
  });
});

it.each([["Drive in light", <DriveLayout key="d" />, "light", "light"], ["Drive in dark", <DriveLayout key="n" />, "dark", "dark"], ["Admin in dark", <AdminLayout key="a" />, "light", "dark"]] as const)("shows %s", async (_what, layout, phone, shown) => {
  useOps.setState({ ready: true, live: true, hydrating: false, roles: NONE });
  const view = await render(<ThemeProvider scheme={phone}>{layout}</ThemeProvider>);
  expect(StyleSheet.flatten(view.getByTestId("gate-no_role").props.style).backgroundColor).toBe(palette[shown].bg);
});
