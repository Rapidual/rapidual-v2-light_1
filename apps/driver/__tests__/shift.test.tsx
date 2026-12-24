import { PanResponder } from "react-native";
import { render, waitFor } from "@testing-library/react-native";
import { gateFor, homeFor, mayOpen, tabsFor, type Roles } from "@/lib/roles";
import { NEED_LOCATION, useShift } from "@/store/shift";
import { createSwipe, SWIPE_COMMIT, swipeProgress } from "@/components/SwipeToConfirm";
import { intakeStep } from "@/components/IntakeOrder";
import { ordersInPlant } from "../app/(app)/(tabs)/washhq";
import { submitBagCount } from "@/data/ops";
import { supabase } from "@/lib/supabase";
import type { BagRow } from "@rapidual/utils";

const mockSegments = jest.fn((): string[] => ["(app)", "(tabs)", "manifest"]);
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn() }),
  useSegments: () => mockSegments(),
  Stack: Object.assign(() => null, { Screen: () => null }),
}));
jest.mock("@/lib/auth", () => ({ signOut: jest.fn() }));
jest.mock("@/components/DriverPresence", () => ({ DriverPresence: () => null }));
const mockStart = jest.fn(async () => true);
const mockStop = jest.fn(async () => {});
jest.mock("@/lib/location", () => ({ startBackgroundLocation: () => mockStart(), stopBackgroundLocation: () => mockStop() }));
const mockShifts = {
  readShift: jest.fn(), startShift: jest.fn(), endShift: jest.fn(async (): Promise<string | null> => null),
};
jest.mock("@/data/shifts", () => ({
  readShift: () => mockShifts.readShift(), startShift: () => mockShifts.startShift(), endShift: () => mockShifts.endShift(), onlineDriverIds: async () => [],
}));

import AppLayout from "../app/(app)/_layout";
import { useOps } from "@/store/manifest";

const DRIVER: Roles = { driver: true, washhq: false, admin: false };
const WASH: Roles = { driver: false, washhq: true, admin: false };
const ADMIN: Roles = { driver: false, washhq: false, admin: true };
const NONE: Roles = { driver: false, washhq: false, admin: false };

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
    mockShifts.readShift.mockResolvedValue({ ok: false, message: "You're offline." });
    await useShift.getState().load("d1", []);
    expect(useShift.getState()).toMatchObject({ status: "unknown", error: "You're offline." });
  });
});

describe("each role sees its own job", () => {
  it("has its own home and tabs", () => {
    expect([homeFor(DRIVER), homeFor(WASH), homeFor(ADMIN)]).toEqual(["/(app)/manifest", "/(app)/washhq", "/(app)/dispatch"]);
    expect(tabsFor(DRIVER)).toEqual(["manifest", "earnings", "account"]);
    expect(tabsFor(WASH)).toEqual(["washhq", "account"]);
    expect(tabsFor(ADMIN)).toEqual(["washhq", "dispatch", "reports", "account"]);
  });

  it("turns away an address outside the role", () => {
    expect(mayOpen(["(app)", "(tabs)", "dispatch"], DRIVER)).toBe(false);
    expect(mayOpen(["(app)", "(tabs)", "reports"], DRIVER)).toBe(false);
    expect(mayOpen(["(app)", "(tabs)", "reports"], WASH)).toBe(false);
    expect(mayOpen(["(app)", "(tabs)", "reports"], ADMIN)).toBe(true);
    expect(mayOpen(["(app)", "washhq", "[orderId]"], DRIVER)).toBe(false);
    expect(mayOpen(["(app)", "stop", "[id]"], WASH)).toBe(false);
    expect(mayOpen(["(app)", "delete-account"], NONE)).toBe(true);
  });

  it("sends WashHQ staff to intake", async () => {
    useOps.setState({ ready: true, live: true, hydrating: false, roles: WASH });
    await render(<AppLayout />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/(app)/washhq"));
  });

  it("tells a customer who signs in here what to do, and shows no route", async () => {
    useOps.setState({ ready: true, live: true, hydrating: false, roles: NONE });
    const view = await render(<AppLayout />);
    expect(view.getByTestId("gate-no_role")).toBeOnTheScreen();
    expect(gateFor({ ready: true, live: false, hydrating: true, roles: NONE })).toBe("loading");
    expect(gateFor({ ready: true, live: false, hydrating: false, roles: NONE })).toBe("offline");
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
    swipe.update({ width: 320, off: true, onConfirm });
    release(256);
    expect(onConfirm).toHaveBeenCalledTimes(1);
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
