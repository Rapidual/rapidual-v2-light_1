import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => ({ width: 393, height: 852, scale: 3, fontScale: 1 }) }));

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  Stack: Object.assign(() => jest.requireActual("react").createElement(jest.requireActual("react-native").View, { testID: "stack" }), { Screen: () => null }),
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]),
}));
jest.mock("@/lib/addresses", () => ({ fetchAddresses: async () => [{ id: "a1", zip: "92660", lat: 33.6, lng: -117.9 }] }));
const mockRpc = jest.fn();
const mockTable = jest.fn();
jest.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...a: unknown[]) => mockRpc(...a),
    from: (table: string) => {
      const asked: Record<string, unknown> = {};
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit", "ilike", "lte"]) q[m] = (...a: unknown[]) => { asked[m] = a; return q; };
      q.eq = (c: string, v: unknown) => { asked[c] = v; return q; };
      q.in = (c: string, v: unknown) => { asked[c] = v; return q; };
      const answer = () => ({ data: mockTable(table, asked) ?? null, error: null });
      q.maybeSingle = async () => answer();
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok);
      return q;
    },
  },
}));

import StockScan from "../app/(partner)/stock-scan";
import { StoreWeek } from "@/partner/Pulse";
import { cleanBarcode, findByBarcode, readPulse } from "@/partner/plus";
import { usePartner } from "@/partner/store";
import { useRoles } from "@/store/roles";
import { Finds } from "@/shop/Finds";
import { GiftNote } from "@/shop/GiftNote";
import { useShopPlus } from "@/shop/plus";
import { cartToday, daysWords, deliversToday, fetchDays, forgetDays, forgetToday, todayWords, useNoteSearch, useToday } from "@/shop/today";
import { useShopCart } from "@/store/shopCart";
import { Text } from "react-native";

const answers: Record<string, unknown> = {};
const mine = (n: number, over = {}) => ({ id: `p${n}`, source: "manual", external_id: `x${n}`, name: `Mug ${n}`, price_cents: 1000, stock: 4, status: "live", ...over });
const store = { id: "s1", name: "Gift Shop" } as never;
beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  forgetToday();
  forgetDays();
  useShopCart.getState().clear();
  for (const k of Object.keys(answers)) delete answers[k];
  Object.assign(answers, { shop_plus: true });
  mockRpc.mockImplementation(async (name: string) => (answers[name] instanceof Error ? { data: null, error: { message: (answers[name] as Error).message, hint: "said" }, status: 400 } : name in answers ? { data: answers[name], error: null, status: 200 } : { data: null, error: null, status: 200 }));
  mockTable.mockReturnValue([]);
});

describe("comes today", () => {
  const by = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
  it("says when, then how long is left", () => {
    expect(todayWords("2026-12-29T01:00:00Z", Date.parse("2026-12-28T20:00:00Z"))).toBe("Order by 5:00 PM, get it today");
    expect(todayWords("2026-12-29T01:00:00Z", Date.parse("2026-12-29T00:35:30Z"))).toBe("Order in 24 min, get it today");
  });
  it("needs every store in the cart, and the first to close sets it", () => {
    const today = { s1: "2026-12-29T01:00:00Z", s2: "2026-12-28T23:30:00Z" };
    expect(cartToday(["s1", "s2"], today)).toBe(today.s2);
    expect(cartToday(["s1", "s3"], today)).toBeNull();
    expect(cartToday([], today)).toBeNull();
  });
  function Probe() { useShopPlus(); return <Text testID="probe">{JSON.stringify(useToday())}</Text>; }
  // The tests run on Saturdays too.
  const REAL = ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "queueMicrotask", "nextTick", "performance", "requestAnimationFrame", "cancelAnimationFrame"] as const;
  const itsNow = (when: string) => jest.useFakeTimers({ now: Date.parse(when), doNotFake: [...REAL] });
  afterEach(() => jest.useRealTimers());
  it("promises nothing on a Saturday, when no store order goes out", async () => {
    itsNow("2026-12-26T18:00:00Z");
    expect(deliversToday([1, 2, 3, 4, 5])).toBe(false);
    answers.shop_today = [{ store_id: "s1", order_by: by(30) }];
    await render(<Probe />);
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("shop_today", { p_zip: "92660" }));
    expect(screen.getByTestId("probe")).toHaveTextContent("{}");
    // Friday evening here is already Saturday in London.
    expect(deliversToday([1, 2, 3, 4, 5], Date.parse("2026-12-26T02:00:00Z"))).toBe(true);
  });
  it("promises a Saturday once stores deliver on Saturdays", async () => {
    itsNow("2026-12-26T18:00:00Z");
    answers.shop_today = [{ store_id: "s1", order_by: by(30) }];
    answers.shop_days = [0, 1, 2, 3, 4, 5, 6];
    await render(<Probe />);
    await waitFor(() => expect(Object.keys(JSON.parse(screen.getByTestId("probe").props.children))).toEqual(["s1"]));
    expect(mockRpc.mock.calls.filter(([name]) => name === "shop_days")).toHaveLength(1);
  });
  it("stays Monday to Friday on an older server, or when nothing answers", async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: "no function" }, status: 404 });
    expect(await fetchDays()).toEqual([1, 2, 3, 4, 5]);
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: "busy" }, status: 503 });
    expect(await fetchDays()).toBeUndefined();
    mockRpc.mockRejectedValueOnce(new Error("offline"));
    expect(await fetchDays()).toBeUndefined();
  });
  it("says the days as a person would", () => {
    expect(daysWords([1, 2, 3, 4, 5])).toBe("Monday to Friday");
    expect(daysWords([6, 1, 2, 3, 4, 5])).toBe("Monday to Saturday");
    expect(daysWords([0, 5, 6])).toBe("Friday to Sunday");
    expect(daysWords([1, 3, 5])).toBe("Monday, Wednesday and Friday");
    expect(daysWords([0, 6])).toBe("Saturday and Sunday");
    expect(daysWords([2])).toBe("Tuesday");
    expect(daysWords([])).toBe("");
  });
  it("promises nothing that has passed, and nothing while it's off", async () => {
    itsNow("2026-12-28T18:00:00Z");
    answers.shop_today = [{ store_id: "s1", order_by: by(30) }, { store_id: "s2", order_by: by(-1) }];
    const view = await render(<Probe />);
    await waitFor(() => expect(Object.keys(JSON.parse(screen.getByTestId("probe").props.children))).toEqual(["s1"]));
    expect(mockRpc).toHaveBeenCalledWith("shop_today", { p_zip: "92660" });
    await view.unmount();
    answers.shop_plus = false;
    await render(<Probe />);
    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("{}"));
  });
});

describe("in stock nearby", () => {
  const find = (n: number) => ({ id: `p${n}`, store_id: "s1", store_name: "Gift Shop", name: `Mug ${n}`, price_cents: 1000 * n, image_url: null, in_stock: true });
  it("adds to the cart from the tile", async () => {
    answers.shop_finds = [1, 2, 3, 4].map(find);
    await render(<Finds stores={[store]} today={{ s1: "x" }} />);
    expect(await screen.findByText("At your door today")).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId("find-add-p2"));
    expect(useShopCart.getState().lines.p2).toMatchObject({ qty: 1, seenCents: 2000 });
    expect(screen.getByLabelText("Add another Mug 2. 1 in your cart")).toBeOnTheScreen();
  });
  it("doesn't say today when no store can, and hides a bare shelf", async () => {
    answers.shop_finds = [1, 2, 3, 4].map(find);
    const view = await render(<Finds stores={[store]} today={{}} />);
    expect(await screen.findByText("On the shelf near you")).toBeOnTheScreen();
    await view.unmount();
    answers.shop_finds = [find(1)];
    await render(<Finds stores={[store]} today={{}} />);
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("shop_finds", expect.anything()));
    expect(screen.queryByTestId("shop-finds")).toBeNull();
  });
});

it("notes a search once they stop typing, and never half a word", async () => {
  jest.useFakeTimers();
  function Probe({ term }: { term: string }) { useNoteSearch(term, 0); return null; }
  const view = await render(<Probe term="bi" />);
  await act(async () => { jest.advanceTimersByTime(3000); });
  await view.rerender(<Probe term="birthday ca" />);
  await act(async () => { jest.advanceTimersByTime(500); });
  await view.rerender(<Probe term="birthday candles" />);
  await act(async () => { jest.advanceTimersByTime(3000); });
  jest.useRealTimers();
  expect(mockRpc.mock.calls.filter((c) => c[0] === "note_search").map((c) => c[1])).toEqual([{ p_term: "birthday candles", p_found: 0 }]);
});

describe("gift note", () => {
  it("saves, and says when it's too late", async () => {
    mockTable.mockReturnValue(null);
    await render(<GiftNote orderId="o1" open />);
    await fireEvent.press(await screen.findByTestId("gift-edit"));
    await fireEvent.changeText(screen.getByTestId("gift-text"), "Happy birthday");
    answers.set_gift_note = new Error("It's already packed, so the note can't change.");
    await fireEvent.press(screen.getByTestId("gift-save"));
    expect(await screen.findByText("It's already packed, so the note can't change.")).toBeOnTheScreen();
    delete answers.set_gift_note;
    await fireEvent.press(screen.getByTestId("gift-save"));
    expect(await screen.findByText("Your gift note")).toBeOnTheScreen();
    expect(screen.getByText("Happy birthday")).toBeOnTheScreen();
  });
  it("isn't offered after the store packs", async () => {
    mockTable.mockReturnValue(null);
    await render(<GiftNote orderId="o1" open={false} />);
    await waitFor(() => expect(mockTable).toHaveBeenCalled());
    expect(screen.queryByTestId("gift-note")).toBeNull();
  });
});

describe("the store's side", () => {
  beforeEach(() => usePartner.setState({ status: "ready", partner: { id: "x", name: "P", status: "approved", note: null, stores: [store] }, storeId: "s1" } as never));
  it("shows the week, and what nobody has", async () => {
    answers.store_pulse = { orders: 3, orders_before: 1, cents: 12000, cents_before: 4000, answer_minutes: 4, had_percent: 92, missed: 0, low: 2 };
    answers.store_demand = [{ term: "birthday candles", people: 5 }];
    await render(<StoreWeek storeId="s1" />);
    expect(await screen.findByLabelText("Sales: $120.00. $40.00 last week")).toBeOnTheScreen();
    await fireEvent.press(await screen.findByTestId("wanted-birthday candles"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/product-edit", params: { name: "birthday candles" } });
    expect(readPulse(null)).toBeNull();
  });
  it("finds a barcode with or without the leading zero", async () => {
    mockTable.mockImplementation((_t: string, asked: { barcode?: string[] }) => (asked.barcode?.includes("012345678905") ? [mine(1)] : []));
    expect((await findByBarcode("s1", "0012345678905"))?.id).toBe("p1");
    expect(await findByBarcode("s1", "999999")).toBeNull();
    expect(cleanBarcode(" 0123456789012 ")).toBe("0123456789012");
    expect(cleanBarcode("a b")).toBeNull();
  });
  it("counts what's scanned, then is ready for the next", async () => {
    mockTable.mockImplementation((_t: string, asked: { barcode?: string[] }) => (asked.barcode ? [mine(1)] : []));
    await render(<StockScan />);
    await fireEvent.changeText(screen.getByTestId("scan-code"), "0123456789012");
    await fireEvent.press(screen.getByTestId("scan-find"));
    await fireEvent.press(await screen.findByTestId("scan-have-plus").catch(() => screen.getByLabelText(/^Add one|More|Increase/)));
    await fireEvent.press(screen.getByTestId("scan-save"));
    expect(await screen.findByText("Mug 1: 5 in stock.")).toBeOnTheScreen();
    expect(mockRpc).toHaveBeenCalledWith("set_product_stock", { p_product: "p1", p_stock: 5, p_barcode: null });
  });
  it("remembers a new barcode on the product they pick", async () => {
    mockTable.mockImplementation((_t: string, asked: { ilike?: unknown }) => (asked.ilike ? [mine(7)] : []));
    await render(<StockScan />);
    await fireEvent.changeText(screen.getByTestId("scan-code"), "5550001112223");
    await fireEvent.press(screen.getByTestId("scan-find"));
    await fireEvent.changeText(await screen.findByTestId("scan-name"), "mug");
    await fireEvent.press(await screen.findByTestId("scan-pick-p7"));
    await fireEvent.press(await screen.findByTestId("scan-save"));
    await waitFor(() => expect(mockRpc).toHaveBeenCalledWith("set_product_stock", { p_product: "p7", p_stock: 4, p_barcode: "5550001112223" }));
  });
});

describe("a store screen opened from a notification", () => {
  it("waits for the store, then shows the screen, and can try again", async () => {
    const PartnerLayout = (jest.requireActual("../app/(partner)/_layout") as { default: () => React.JSX.Element }).default;
    useRoles.setState({ userId: "u1", roles: { driver: false, washhq: false, admin: false, partner: true } } as never);
    const load = jest.fn(async () => undefined);
    usePartner.setState({ status: "loading", partner: null, storeId: null, load } as never);
    await render(<PartnerLayout />);
    expect(screen.getByTestId("partner-store-loading")).toBeOnTheScreen();
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => { usePartner.setState({ status: "error" } as never); });
    await fireEvent.press(screen.getByTestId("partner-store-retry"));
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => { usePartner.setState({ status: "ready" } as never); });
    expect(screen.getByTestId("stack")).toBeOnTheScreen();
  });
});
