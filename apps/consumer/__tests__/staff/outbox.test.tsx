import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render } from "@testing-library/react-native";
import type { BagRow, DispatchWorld, StopRow } from "@rapidual/utils";
import { bagFor, findLoad, isNoSignal, notOurs, refuseScan, whoseBag, waitingLabel, withPending, type StopAction } from "@/staff/lib/outbox";

const DRIVER = "d1";
const ORDER = "22222222-2222-4222-8222-222222222222";
const TODAY = "2026-10-06";
jest.mock("@/staff/lib/ocDate", () => ({ ocToday: () => "2026-10-06", ocWeekday: () => "Tuesday" }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }) }));

/** A small server that keeps the rules that matter: scans before finishing, and only your own stops. */
const mockNet = { up: true, dropReply: false, session: true, refuse: null as string | null, broken: false };
const mockServer = { status: "pending", mine: true, scans: [] as string[], photos: [] as string[], calls: [] as string[] };
const mockBags = ["RPL-22222222-B1", "RPL-22222222-B2"];
const mockLost = { data: null, error: { message: "TypeError: Network request failed", code: "" }, status: 0 };
const mockReply = <T,>(body: T) => (mockNet.dropReply ? mockLost : body);

jest.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: mockNet.session ? { user: { id: "d1" } } : null } }) },
    storage: { from: () => ({ upload: async (path: string) => {
      if (!mockNet.up) return { error: { message: "Network request failed" } };
      if (mockServer.photos.includes(path)) return { error: { message: "The resource already exists", statusCode: "409" } };
      mockServer.photos.push(path);
      return { error: null };
    } }) },
    from: (table: string) => ({
      select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }),
      insert: async (row: { tag_id?: string }) => {
        if (!mockNet.up) return mockLost;
        mockServer.calls.push(`${table}:${row.tag_id ?? "photo"}`);
        if (mockNet.refuse) return { error: { message: mockNet.refuse, code: "P0001" }, status: 400 };
        if (row.tag_id && mockServer.scans.includes(row.tag_id)) return { error: { message: "duplicate key", code: "23505" }, status: 409 };
        if (row.tag_id) { mockServer.scans.push(row.tag_id); mockServer.status = "enroute"; }
        return mockReply({ error: null, status: 201 });
      },
      update: (patch: { status?: string }) => ({ eq: (_c: string, id: string) => ({ select: async () => {
        if (!mockNet.up) return mockLost;
        if (mockNet.broken && id === "s1") return { data: null, error: { message: "server error" }, status: 500 };
        mockServer.calls.push(patch.status ?? "proof");
        if (!mockServer.mine) return { data: [], error: null, status: 200 };
        if (patch.status === "completed" && mockServer.scans.length < 2) return { data: null, error: { message: "Scan every bag, or mark an exception if the count is wrong", code: "P0001" }, status: 400 };
        if (patch.status) mockServer.status = patch.status;
        return mockReply({ data: [{ id: "s1" }], error: null, status: 200 });
      } }) }),
    }),
  },
}));

const world = (): DispatchWorld => ({
  stops: [{ id: "s1", serviceDate: TODAY, seq: 1, kind: "laundry_pickup", status: mockServer.status, assignedDriverId: "d1", acceptedAt: "x", orderId: ORDER, retailOrderId: null, customerName: "Nora", address: "1 Main", lat: null, lng: null, scannedTags: [...mockServer.scans] } as unknown as StopRow],
  bags: mockBags.map((tagId, i) => ({ id: `b${i}`, orderId: ORDER, tagId, seq: i + 1, custody: mockServer.scans.includes(tagId) ? "picked_up" : "tagged" }) as BagRow),
});
jest.mock("@/staff/data/ops", () => ({
  ...jest.requireActual("@/staff/data/ops"),
  supabaseConfigured: () => true,
  loadLiveOps: async () => (mockNet.up
    ? { mode: "live", world: mockWorld(), userId: "d1", driverName: "Dana", roles: { driver: true, washhq: false, admin: false }, drivers: [] }
    : { mode: "error", message: "You're offline. This is your last saved view." }),
}));
const mockWorld = world;
jest.mock("@/staff/data/earnings", () => ({ deviceOffline: async () => !mockNet.up }));

import { useOps } from "@/staff/store/manifest";
import { MAX_BUSY, useOutbox } from "@/staff/store/outbox";
import { useSession } from "@/store/session";
import { PendingNotice } from "@/staff/components/PendingNotice";

const ops = () => useOps.getState();
const stop = () => ops().manifest.stops[0]!;
const waiting = () => useOutbox.getState().items;

beforeEach(async () => {
  Object.assign(mockNet, { up: true, dropReply: false, session: true, refuse: null, broken: false });
  Object.assign(mockServer, { status: "pending", mine: true, scans: [], photos: [], calls: [] });
  useOutbox.setState({ items: [], refusals: [], sending: false });
  jest.spyOn(Date, "now").mockReturnValue((clock += 60_000));
  global.fetch = jest.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) })) as unknown as typeof fetch;
  await ops().hydrate();
});
afterEach(() => jest.restoreAllMocks());
let clock = Date.parse("2026-10-06T17:00:00Z");
const later = () => { jest.spyOn(Date, "now").mockReturnValue((clock += 60_000)); };

describe("a whole pickup with no signal", () => {
  it("keeps going on the phone, then sends every step in the order it happened", async () => {
    mockNet.up = false;
    expect(await ops().startStop("s1")).toBeNull();
    expect(await ops().scanStop("s1", mockBags[0]!)).toBeNull();
    expect(await ops().scanStop("s1", mockBags[1]!)).toBeNull();
    expect(await ops().completeStop("s1")).toBeNull();
    expect(stop()).toMatchObject({ stopStatus: "completed", status: "done" });
    expect(waiting()).toHaveLength(4);
    expect(mockServer.calls).toEqual([]);

    mockNet.up = true; later();
    await ops().sendPending();
    expect(mockServer.calls).toEqual(["enroute", `stop_scans:${mockBags[0]}`, `stop_scans:${mockBags[1]}`, "completed"]);
    expect(waiting()).toEqual([]);
    expect(stop().stopStatus).toBe("completed");
  });

  it("checks a scan itself, so a wrong bag never goes in the car", async () => {
    mockNet.up = false;
    expect(await ops().scanStop("s1", "RPL-99999999-B1")).toBe("That bag isn't for this stop. Check the tag and try again.");
    expect(waiting()).toEqual([]);
  });

  it("survives the app closing: the route and the unsent work are both on the phone", async () => {
    mockNet.up = false;
    await ops().startStop("s1");
    expect(await AsyncStorage.getItem("rapidual.outbox")).toContain('"type":"start"');
    useOps.setState({ live: false, ready: false, userId: "", base: { stops: [], bags: [] }, world: { stops: [], bags: [] }, manifest: { ...ops().manifest, stops: [] } });
    useSession.setState({ user: { id: "d2" } as never });
    await ops().hydrate();
    expect(ops().manifest.stops).toEqual([]);
    useSession.setState({ user: { id: DRIVER } as never });
    await ops().hydrate();
    expect(stop()).toMatchObject({ customerName: "Nora", stopStatus: "enroute" });
    expect(ops().error).toMatch(/offline/);
  });
});

describe("the code printed on a hamper, with no signal", () => {
  const A = "rpd 4k7q 9m", B = "RPD-2BBB-22";
  const scan = (tag: string): StopAction => ({ type: "scan", stopId: "s1", tag });

  it("puts each new one on the next bag, in any spelling, and finds it again", () => {
    const after = withPending(world(), [scan(A), scan(B), scan("RPD4K7Q9M")]);
    expect(after.bags.map((b) => [b.hamper, b.custody])).toEqual([["RPD4K7Q9M", "picked_up"], ["RPD2BBB22", "picked_up"]]);
    expect(after.stops[0]!.scannedTags).toEqual(mockBags);
    expect(bagFor(after, "rpd4k7q9m")?.tagId).toBe(mockBags[0]);
  });
  it("says so when there's one more than they booked", () => {
    const after = withPending(world(), [scan(A), scan(B)]);
    expect(refuseScan(after, "s1", "RPD 3CCC 33")).toMatch(/already scanned.*take it, and WashHQ adds it/);
  });
  it("won't put one in use on a second order, and says whose it is", () => {
    const w = world();
    w.stops.push({ ...w.stops[0]!, id: "s2", orderId: "o2", customerName: "Nora P", seq: 2 });
    w.bags.push({ id: "n1", orderId: "o2", tagId: "RPL-99999999-B1", seq: 1, custody: "picked_up", hamper: "RPD4K7Q9M" });
    expect(whoseBag(w, "s1", A)).toMatch(/^That bag is already in use for Nora P\..*\(714\) 321-1421/);
    w.bags[2]!.custody = "delivered";
    expect(whoseBag(w, "s1", A)).toBeNull();
    expect(refuseScan(w, "s1", A)).toBeNull();
  });
  it("loads and brings back by hamper, and only the right one", () => {
    const w = world();
    w.stops[0] = { ...w.stops[0]!, kind: "laundry_return" };
    w.bags = w.bags.map((b, i) => ({ ...b, custody: "ready" as const, hamper: i ? "RPD2BBB22" : "RPD4K7Q9M" }));
    expect(findLoad(w, A)).toMatchObject({ bag: { tagId: mockBags[0] } });
    expect(refuseScan(w, "s1", A)).toBeNull();
    expect(refuseScan(w, "s1", "RPD 3CCC 33")).toMatch(/isn't on this order/);
  });
  it("knows a code that isn't ours before asking anyone", () => {
    expect(notOurs("https://menu.example.com/lunch")).toBe("That isn't a bag code. It looks like RPD 4K7Q 9M.");
    for (const ours of [A, mockBags[0]!, "https://rapidual.com/b/RPD-4K7Q-9M"]) expect(notOurs(ours)).toBeNull();
  });
});

it("takes a pickup with fewer bags than booked off the driver's hands, with no signal", () => {
  const two = withPending(world(), [{ type: "scan", stopId: "s1", tag: mockBags[0]! }, { type: "problem", stopId: "s1", exception: "wrong_bag_count", note: "Scanned 1 of 2" }]);
  expect(two.stops[0]).toMatchObject({ status: "exception", exceptionNote: "Scanned 1 of 2" });
  expect(two.bags.map((b) => b.tagId)).toEqual([mockBags[0]]);
  // Nothing scanned, so nothing is known yet. The bags stay.
  const none = withPending(world(), [{ type: "problem", stopId: "s1", exception: "wrong_bag_count", note: null }]);
  expect(none.bags).toHaveLength(2);
});

describe("when the signal comes and goes", () => {
  it("sends an action again when only the answer was lost, and it counts once", async () => {
    mockNet.dropReply = true;
    expect(await ops().scanStop("s1", mockBags[0]!)).toBeNull();
    expect(waiting()).toHaveLength(1);
    mockNet.dropReply = false; later();
    await ops().sendPending();
    expect(mockServer.scans).toEqual([mockBags[0]]);
    expect(waiting()).toEqual([]);
    expect(useOutbox.getState().refusals).toEqual([]);
  });

  it("does not take a sign-in that can't refresh for a stop that was taken away", async () => {
    mockNet.session = false;
    expect(await ops().startStop("s1")).toBeNull();
    expect(waiting()).toHaveLength(1);
    expect(mockServer.calls).toEqual([]);
  });

  it("uploads a photo once, to the same file", async () => {
    mockNet.up = false;
    expect(await ops().savePhoto("s1", "file:///bag.jpg")).toBeNull();
    const queued = waiting()[0] as Extract<StopAction, { type: "photo" }>;
    expect(queued.path).toMatch(new RegExp(`^${DRIVER}/${ORDER}/scheduled-\\d+\\.jpg$`));
    mockServer.photos.push(queued.path);
    mockNet.up = true; later();
    await ops().sendPending();
    expect(mockServer.photos).toEqual([queued.path]);
    expect(mockServer.calls).toEqual(["custody_photos:photo", "proof"]);
  });
});

describe("when the server says no", () => {
  it("says so on the spot with signal, and keeps nothing", async () => {
    expect(await ops().completeStop("s1")).toMatch(/^Scan every bag/);
    expect(waiting()).toEqual([]);
  });

  it("later, puts the stop back, drops what depended on it, and tells the driver", async () => {
    mockNet.up = false;
    await ops().startStop("s1");
    await ops().scanStop("s1", mockBags[0]!);
    mockNet.up = true; mockServer.mine = false; later();
    await ops().sendPending();
    expect(waiting()).toEqual([]);
    expect(stop().stopStatus).toBe("pending");
    const view = await render(<PendingNotice />);
    expect(view.getByText("Nora needs another look")).toBeTruthy();
    expect(view.getByText(/isn't on your route anymore/)).toBeTruthy();
    await fireEvent.press(view.getByTestId("refused-dismiss-s1"));
    expect(view.queryByText("Nora needs another look")).toBeNull();
  });
});

describe("nothing is ever lost", () => {
  const ref = (over: object) => ({ id: `q${Math.random()}`, userId: DRIVER, name: "Nora", tries: 0, ...over }) as never;

  it("sets a stop aside while the server fails on it, sends the others, and finishes it when the server is well", async () => {
    mockNet.broken = true;
    mockServer.scans = [...mockBags];
    useOutbox.setState({ items: [ref({ type: "start", stopId: "s1" }), ref({ type: "complete", stopId: "s1" }), ref({ type: "start", stopId: "s2" })] });
    for (let i = 0; i < MAX_BUSY; i += 1) await useOutbox.getState().flush(DRIVER);
    // The other stop went. This one is still here, both steps of it.
    expect(waiting().map((i) => [i.stopId, i.type])).toEqual([["s1", "start"], ["s1", "complete"]]);
    expect(useOutbox.getState().refusals).toEqual([]);
    const view = await render(<PendingNotice />);
    expect(view.getByText(/Nothing is lost/)).toBeTruthy();
    mockNet.broken = false;
    await ops().sendPending(true);
    expect(waiting()).toEqual([]);
    expect(mockServer.calls.slice(-2)).toEqual(["enroute", "completed"]);
  });

  it("a photo that's gone doesn't take the delivery with it", async () => {
    mockServer.scans = [...mockBags];
    global.fetch = jest.fn(async () => { throw new Error("no such file"); }) as unknown as typeof fetch;
    useOutbox.setState({ items: [ref({ type: "photo", stopId: "s1", uri: "proof:x.jpg", path: "p", orderId: null, stage: null }), ref({ type: "complete", stopId: "s1" })] });
    await useOutbox.getState().flush(DRIVER);
    expect(mockServer.calls).toEqual(["completed"]);
    expect(useOutbox.getState().refusals).toEqual([expect.objectContaining({ photo: true })]);
    const view = await render(<PendingNotice />);
    expect(view.getByText("The photo at Nora didn't save")).toBeTruthy();
  });
});

describe("the notice", () => {
  it("shows only this driver's work", async () => {
    useOutbox.getState().add("d2", "Someone else", { type: "start", stopId: "s9" });
    const view = await render(<PendingNotice />);
    expect(view.queryByTestId("pending-work")).toBeNull();
  });
  it("counts plainly", () => {
    expect(waitingLabel(1)).toBe("1 change is saved on this phone. It'll send when you have signal.");
    expect(waitingLabel(3)).toBe("3 changes are saved on this phone. They'll send when you have signal.");
  });
});

it("tells no signal from no", () => {
  expect(isNoSignal(null)).toBe(false);
  expect(isNoSignal({ message: "Network request failed", code: "" }, 0)).toBe(true);
  expect(isNoSignal({ message: "JWT expired", code: "PGRST301" }, 401)).toBe(true);
  expect(isNoSignal({ message: "bad gateway" }, 502)).toBe(true);
  expect(isNoSignal({ message: "Scan every bag", code: "P0001" }, 400)).toBe(false);
  expect(isNoSignal({ message: "too big", statusCode: "413" })).toBe(false);
});

it("a finished stop doesn't move again, and a return's bags are delivered with it", () => {
  const w = world();
  const back: DispatchWorld = { stops: [{ ...w.stops[0]!, kind: "laundry_return" }], bags: w.bags.map((b) => ({ ...b, custody: "ready" as const })) };
  expect(refuseScan(back, "s1", mockBags[0]!.toLowerCase())).toBeNull();
  const done = withPending(back, [...mockBags.map((tag) => ({ type: "scan" as const, stopId: "s1", tag })), { type: "complete", stopId: "s1" }, { type: "start", stopId: "s1" }]);
  expect(done.stops[0]!.status).toBe("completed");
  expect(done.bags.map((b) => b.custody)).toEqual(["delivered", "delivered"]);
  expect(refuseScan(done, "s1", mockBags[0]!)).toBe("This stop is already done. Nothing more to scan here.");
});
