import { AppState } from "react-native";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]),
}));
jest.mock("@/lib/live", () => ({ currentUserId: async () => "u1", ownerId: async () => "u1", isLive: async () => true }));
jest.mock("@/components/map/TrackMap", () => ({ TrackMap: () => { const { View } = jest.requireActual("react-native"); return <View testID="track-map" />; } }));
const mockRpc = jest.fn();
const mockTables: Record<string, unknown> = {};
jest.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...a: unknown[]) => { const q = Object.assign(Promise.resolve(mockRpc(...a)), { setHeader: () => q }); return q; },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "is", "order", "limit", "range", "setHeader", "not", "gt", "gte"]) q[m] = () => q;
      let ids: string[] | null = null;
      q.in = (_c: string, v: string[]) => { ids = v; return q; };
      const answer = () => ({ data: ids && Array.isArray(mockTables[table]) ? (mockTables[table] as { id: string }[]).filter((r) => ids!.includes(r.id)) : mockTables[table] ?? null, error: table in mockTables ? null : { message: "Network request failed" } });
      q.maybeSingle = async () => { const { data, error } = answer(); return { data: Array.isArray(data) ? data[0] ?? null : data, error }; };
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok);
      return q;
    },
  },
}));

import ShopOrderPage from "../app/shop/order/[id]";
import { Heart } from "@/shop/Heart";
import { ShopRails } from "@/shop/Rails";
import { OrderTracking, trackingWords } from "@/shop/OrderTracking";
import { readTracking, useFavorites } from "@/shop/plus";
import { SwapPicker } from "@/partner/SwapPicker";
import { answerOrder } from "@/partner/data";
import { readShopOrder } from "@/data/shopOrder";
import { orderAgain } from "@/shop/again";
import { useShopCart } from "@/store/shopCart";

const answers: Record<string, unknown> = {};
const product = (n: number, over = {}) => ({ id: `p${n}`, store_id: "s1", name: `Mug ${n}`, description: null, price_cents: 1000 * n, image_url: null, stock: null, ...over });
const item = (n: number, over = {}) => ({ id: `i${n}`, store_id: "s1", product_id: `p${n}`, name: `Mug ${n}`, price_cents: 1000 * n, qty: 2, confirmed_qty: 2, refunded_qty: 0, replaces: null, ...over });
const order = (items: unknown[], over = {}) => ({
  id: "o1", state: "confirmed", end_reason: null, line1: "1 Main St", city: "Irvine", created_at: "2026-12-28T18:00:00Z", confirm_by: null, delivery: "delivered", delivered_at: "2026-12-28T22:00:00Z",
  items_cents: 6000, tax_cents: 465, delivery_cents: 599, final_items_cents: 6000, final_tax_cents: 465, shop_order_stores: [{ store_id: "s1", store_name: "Gift Shop", state: "confirmed", rating: 5, shop_order_items: items }], ...over,
});
beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: "o1" };
  for (const k of Object.keys(answers)) delete answers[k];
  for (const k of Object.keys(mockTables)) delete mockTables[k];
  Object.assign(answers, { shop_plus: true, shop_receipt: [], shop_tracking: null });
  mockRpc.mockImplementation(async (name: string) => (name in answers ? { data: answers[name], error: null, status: 200 } : { data: null, error: { message: "Network request failed" }, status: 0 }));
  useFavorites.getState().forget();
  useShopCart.getState().clear();
});

describe("favorites", () => {
  it("fills the heart right away, and empties it again if it didn't save", async () => {
    mockTables.shop_favorites = [];
    const problem = jest.fn();
    await render(<Heart kind="product" id="p1" name="Mug" onProblem={problem} />);
    const heart = await screen.findByTestId("heart-p1");
    answers.set_favorite = null;
    await fireEvent.press(heart);
    expect(screen.getByTestId("heart-p1")).toBeChecked();
    expect(mockRpc).toHaveBeenCalledWith("set_favorite", { p_store: null, p_product: "p1", p_on: true });
    delete answers.set_favorite;
    await fireEvent.press(screen.getByTestId("heart-p1"));
    await waitFor(() => expect(problem).toHaveBeenLastCalledWith("That didn't save. Try again."));
    expect(screen.getByTestId("heart-p1")).toBeChecked();
  });
  it("isn't there while it's off", async () => {
    answers.shop_plus = false;
    await render(<Heart kind="store" id="s1" name="Gift Shop" />);
    await waitFor(() => expect(screen.queryByTestId("heart-s1")).toBeNull());
  });
  it("puts saved stores, saved things, and what they've had before on Shop", async () => {
    mockTables.shop_favorites = [{ store_id: "s1", product_id: null }, { store_id: null, product_id: "p2" }];
    mockTables.shop_orders = [order([item(1), item(3, { confirmed_qty: 0 }), item(4)]), order([item(5)], { id: "o2", delivery: "closed" })];
    mockTables.products = [product(1), product(2), product(3), product(4, { stock: 0 }), product(5)];
    await render(<ShopRails stores={[{ id: "s1", name: "Gift Shop", category: "gifts", about: null, line1: "", city: "Irvine", openNow: true, miles: null, products: 3 }]} />);
    expect(await screen.findByTestId("shop-favorite-stores")).toBeOnTheScreen();
    // The test screen has large text, where a rail is a list.
    expect(within(await screen.findByTestId("shop-favorites")).getByTestId("product-p2")).toBeOnTheScreen();
    expect(within(await screen.findByTestId("shop-again")).getByTestId("product-p1")).toBeOnTheScreen();
    // Never got it, sold out, and never delivered.
    for (const id of ["p3", "p4", "p5"]) expect(screen.queryByTestId(`product-${id}`)).toBeNull();
  });
});

describe("ordering again", () => {
  it("fills the cart at today's prices, and a second tap adds nothing", async () => {
    mockTables.products = [product(1, { price_cents: 1200 }), product(2, { stock: 1 })];
    const o = readShopOrder(order([item(1), item(2), item(9, { id: "x", replaces: "i2", product_id: "p9" })]))!;
    expect(await orderAgain(o)).toEqual({ added: 2, missing: [] });
    await orderAgain(o);
    expect(useShopCart.getState().lines).toMatchObject({ p1: { qty: 2, seenCents: 1200 }, p2: { qty: 1 } });
    expect(useShopCart.getState().lines.p9).toBeUndefined();
  });
  it("says what's gone before going to the cart", async () => {
    mockTables.shop_orders = [order([item(1), item(2)])];
    mockTables.products = [product(1)];
    await render(<ShopOrderPage />);
    await fireEvent.press(await screen.findByTestId("order-again-go"));
    expect(await screen.findByTestId("order-again-said")).toHaveTextContent("Mug 2 isn't for sale right now. The rest is in your cart.");
    expect(mockPush).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("order-again-cart"));
    expect(mockPush).toHaveBeenCalledWith("/shop/cart");
  });
  it("changes nothing when it can't check", async () => {
    expect(await orderAgain(readShopOrder(order([item(1)]))!)).toBeNull();
    expect(useShopCart.getState().lines).toEqual({});
  });
});

describe("a swap", () => {
  it("shows under what it replaced", async () => {
    mockTables.shop_orders = [order([item(1, { confirmed_qty: 0 }), item(2, { id: "x", replaces: "i1", price_cents: 1000, qty: 2 })])];
    await render(<ShopOrderPage />);
    expect(await screen.findByTestId("swap-i1")).toHaveTextContent(/Swap: 2 × Mug 2.*\$20\.00/);
    expect(screen.getAllByText(/Mug 2/)).toHaveLength(1);
  });
  it("keeps the choice when more are added", () => {
    const p = { id: "p1", storeId: "s1", name: "Mug", priceCents: 100, stock: null };
    useShopCart.getState().add(p);
    useShopCart.getState().setSwap("p1", true);
    useShopCart.getState().add(p);
    expect(useShopCart.getState().lines.p1).toMatchObject({ qty: 2, swap: true });
  });
  it("lets the store pick, and says what the customer will pay", async () => {
    answers.swap_ideas = [{ id: "p2", name: "Green mug", price_cents: 2400, image_url: null, stock: 1 }, { id: "p3", name: "Red mug", price_cents: 1500, image_url: null, stock: null }];
    const pick = jest.fn();
    const it = { id: "i1", name: "Blue mug", priceCents: 2000, qty: 3, confirmed: null, wantsSwap: true, replaces: null };
    await render(<SwapPicker item={it} need={2} onPick={pick} onClose={() => undefined} />);
    expect(await screen.findByLabelText("Send 1 Green mug. They pay $20.00 each")).toBeOnTheScreen();
    expect(screen.getByText("$24.00, they pay $20.00. You have 1 of the 2 missing")).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText("Send 2 Red mug. They pay $15.00 each"));
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ id: "p3" }), 2);
  });
  it("goes with the answer, and a refusal is said in the server's words", async () => {
    answers.answer_shop_order = "confirmed";
    expect(await answerOrder("o1", "s1", { i1: 1 }, { i1: { productId: "p2", qty: 2 } })).toEqual({ ok: true, state: "confirmed" });
    expect(mockRpc).toHaveBeenCalledWith("answer_shop_order", { p_order: "o1", p_store: "s1", p_items: [{ id: "i1", qty: 1, swap: { product_id: "p2", qty: 2 } }] });
    mockRpc.mockResolvedValueOnce({ data: null, error: { hint: "swap", message: "That swap won't work. Pick another one." } });
    expect(await answerOrder("o1", "s1", { i1: 1 })).toEqual({ ok: false, message: "That swap won't work. Pick another one." });
  });
});

describe("where it is", () => {
  const t = (over = {}) => ({ driver: "Dana", vehicle: "Blue Honda Fit", plate: "8ABC123", picked_up: true, stops_ahead: 2, eta_min: 985, at: null, door: { lat: 33.6, lng: -117.9 }, ...over });
  it("says who, how many stops are first, and when, with only the door on the map", async () => {
    answers.shop_tracking = t();
    await render(<OrderTracking orderId="o1" moving />);
    expect(await screen.findByTestId("shop-tracking-words")).toHaveTextContent("Dana has your order, with 2 stops before yours.");
    expect(screen.getByTestId("shop-tracking-eta")).toHaveTextContent("About 4:25 PM");
    expect(screen.getByText("You'll see Dana here when you're next.")).toBeOnTheScreen();
  });
  it("shows the driver once this door is next, and says so when a refresh keeps failing", async () => {
    jest.useFakeTimers();
    try {
      Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
      answers.shop_tracking = t({ stops_ahead: 0, at: { lat: 33.61, lng: -117.9 }, eta_min: null });
      await render(<OrderTracking orderId="o1" moving />);
      await act(async () => { jest.advanceTimersByTime(10); await Promise.resolve(); });
      expect(screen.getByTestId("track-map")).toBeOnTheScreen();
      expect(screen.queryByTestId("shop-tracking-eta")).toBeNull();
      delete answers.shop_tracking;
      expect(screen.getByText("Dana is on the map now.")).toBeOnTheScreen();
      await act(async () => { jest.advanceTimersByTime(40_000); await Promise.resolve(); });
      expect(screen.getByTestId("track-map")).toBeOnTheScreen();
      expect(screen.getByText(/^You're offline\. This is from /)).toBeOnTheScreen();
    } finally { jest.useRealTimers(); }
  });
  it("reads nothing it can't trust", () => {
    expect(readTracking(null)).toBeNull();
    expect(readTracking({ driver: "Dana" })).toBeNull();
    expect(readTracking(t({ at: { lat: "x", lng: 1 } }))?.at).toBeNull();
    expect(trackingWords(readTracking(t({ picked_up: false }))!)).toBe("Dana is picking up your order.");
    expect(trackingWords(readTracking(t({ stops_ahead: 1 }))!)).toContain("1 stop before");
  });
});
