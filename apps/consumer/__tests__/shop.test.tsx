import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import { forgetSeen } from "@/lib/seen";
import type { Found, Product, ShopStore, StorePage } from "@/data/shop";

const mockHome = { id: "11111111-1111-4111-8111-111111111111", label: "Home", line1: "1 Test Way", city: "Newport Beach", state: "CA", zip: "92660", lat: 33.62, lng: -117.87, routeId: "r", verifiedSource: "mapbox_search" };
const mockPush = jest.fn(); const mockReplace = jest.fn(); let mockParams: Record<string, string> = {}; const mockFocused = new Set<() => void>();
jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  return {
    useRouter: () => ({ push: mockPush, back: jest.fn(), replace: mockReplace, canGoBack: () => true }),
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (effect: () => void) => { useEffect(() => { mockFocused.add(effect); effect(); return () => { mockFocused.delete(effect); }; }, [effect]); },
  };
});
const mockApi = {
  stores: jest.fn(async (_n: unknown): Promise<ShopStore[] | undefined> => []),
  store: jest.fn(async (_id: string): Promise<StorePage | null | undefined> => null),
  products: jest.fn(async (_id: string, _p: number): Promise<Product[] | undefined> => []),
  byId: jest.fn(async (_ids: readonly string[]): Promise<Product[] | undefined> => []),
  search: jest.fn(async (_q: string, _s: string | null): Promise<Found[] | undefined> => []),
};
jest.mock("@/lib/addresses", () => ({ ...jest.requireActual("@/lib/addresses"), fetchAddresses: async () => [mockHome] }));
jest.mock("@/data/shop", () => ({
  ...jest.requireActual("@/data/shop"),
  fetchStores: (n: unknown) => mockApi.stores(n), fetchStore: (id: string) => mockApi.store(id), fetchProducts: (id: string, p: number) => mockApi.products(id, p),
  fetchProductsById: (ids: readonly string[]) => mockApi.byId(ids), searchProducts: (q: string, s: string | null) => mockApi.search(q, s),
}));

const mockShop = {
  rate: jest.fn(async (..._a: unknown[]): Promise<string | null> => null),
  quote: jest.fn(async (_a: string, _i: unknown): Promise<unknown> => null),
  hold: jest.fn(async (_i: { requestId: string; seenCents: number; addressId: string; items: unknown }): Promise<unknown> => ({ ok: true, orderId: "o1" })),
  cancel: jest.fn(async (_id: string): Promise<string | null> => null),
  order: jest.fn(async (_id: string): Promise<unknown> => null),
  list: jest.fn(async (_u: string): Promise<unknown> => []),
  confirm: jest.fn(async (_id: string): Promise<boolean> => false),
};
jest.mock("@/data/shopOrder", () => ({
  ...jest.requireActual("@/data/shopOrder"),
  rateStore: (...a: unknown[]) => mockShop.rate(...a), quoteShopOrder: (a: string, i: unknown) => mockShop.quote(a, i), cancelShopOrder: (id: string) => mockShop.cancel(id), fetchShopOrder: (id: string) => mockShop.order(id), fetchShopOrders: (u: string) => mockShop.list(u),
}));
jest.mock("@/lib/payments", () => ({ listSavedCards: async () => ({ ok: true, cards: [] }), holdForShopOrder: (i: never) => mockShop.hold(i), confirmShopHold: (id: string) => mockShop.confirm(id) }));

jest.mock("@/lib/live", () => ({ ...jest.requireActual("@/lib/live"), currentUserId: async () => "u1" }));

import Orders from "../app/(tabs)/activity";
import Marketplace from "../app/(tabs)/marketplace";
import Store from "../app/shop/[store]";
import ProductPage from "../app/shop/product/[id]";
import ShopCart from "../app/shop/cart";
import ShopOrderPage from "../app/shop/order/[id]";
import { useActivity } from "@/store/activity";
import { readProduct } from "@/data/shop";
import { readQuote, readShopOrder } from "@/data/shopOrder";
import { supabase } from "@/lib/supabase";
import { forgetDays } from "@/shop/today";
import { checkCart, milesBetween, oneTrip } from "@/lib/shopCart";
import { shopCartCount, useShopCart } from "@/store/shopCart";

const show = (screen: React.ReactElement) => render(<ThemeProvider scheme="light">{screen}</ThemeProvider>);
const near: ShopStore = { id: "s1", name: "Paper & Bow", category: "gifts", about: null, line1: "1 Test St", city: "Newport Beach", openNow: true, miles: 1.24, products: 2 };
const page: StorePage = { id: "s1", name: "Paper & Bow", category: "gifts", about: "Cards and gifts.", phone: null, line1: "1 Test St", city: "Newport Beach", lat: 33.62, lng: -117.9, hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00:00", closes: "23:59:59" })), closedDays: [] };
const mug: Product = { id: "p1", storeId: "s1", name: "Mug", description: "Holds coffee.", priceCents: 1850, imageUrl: null, stock: 3 };
const cards: Product = { id: "p2", storeId: "s1", name: "Card set", description: null, priceCents: 900, imageUrl: null, stock: null };
const found = (p: Product): Found => ({ id: p.id, storeId: p.storeId, storeName: "Paper & Bow", name: p.name, priceCents: p.priceCents, imageUrl: null, inStock: p.stock !== 0 });
const lines = () => useShopCart.getState().lines;

beforeEach(() => { forgetSeen();
  jest.clearAllMocks(); mockParams = {}; useShopCart.setState({ lines: {} });
  mockApi.stores.mockResolvedValue([near]); mockApi.store.mockResolvedValue(page); mockApi.products.mockResolvedValue([cards, mug]); mockApi.byId.mockResolvedValue([mug]); mockApi.search.mockResolvedValue([]);
  mockShop.quote.mockResolvedValue(quote());
});
const quote = (over: object = {}) => readQuote({ problem: null, items_cents: 3700, delivery_cents: 599, tax_cents: 287, total_cents: 4586, minimum_cents: 2500, ...over });

describe("Shop with local stores", () => {
  it("shows them first, and can hide the closed ones", async () => {
    mockApi.stores.mockResolvedValue([near, { ...near, id: "s2", name: "Late Books", openNow: false, miles: null }]);
    const view = await show(<Marketplace />);
    expect(await view.findByText("Paper & Bow")).toBeOnTheScreen();
    expect(view.getByText("Gifts · Newport Beach · 1.2 mi")).toBeOnTheScreen();
    // Measured from their address, even before booking has loaded it.
    expect(mockApi.stores).toHaveBeenCalledWith({ lat: 33.62, lng: -117.87 });
    expect(view.queryByText("New local stores are coming to your area")).toBeNull();
    await fireEvent.press(view.getByTestId("shop-open-only"));
    expect(view.queryByText("Late Books")).toBeNull();
    await fireEvent.press(view.getByTestId("local-s1"));
    expect(mockPush).toHaveBeenCalledWith("/shop/s1");
  });

  it("filters by kind of store, and only when there's more than one kind", async () => {
    mockApi.stores.mockResolvedValue([near, { ...near, id: "s2", name: "Late Books", category: "books", openNow: false }, { ...near, id: "s3", name: "Odd Shop", category: "something-new" }]);
    const view = await show(<Marketplace />);
    await fireEvent.press(await view.findByTestId("shop-kind-books"));
    expect(view.getByText("Late Books")).toBeOnTheScreen();
    expect(view.queryByText("Paper & Bow")).toBeNull();
    // Open now and Books together match nothing here, and there's a way out.
    await fireEvent.press(view.getByTestId("shop-open-only"));
    await fireEvent.press(view.getByText("Show closed stores"));
    expect(view.getByText("Late Books")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("shop-kind-other"));
    expect(view.getByText("Odd Shop")).toBeOnTheScreen();
    mockApi.stores.mockResolvedValue([near]);
    expect((await show(<Marketplace />)).queryByTestId("shop-kind-all")).toBeNull();
  });

  it("finds products in every store, and doesn't say we lack something it couldn't look up", async () => {
    mockApi.search.mockResolvedValueOnce(undefined).mockResolvedValue([found(mug)]);
    const view = await show(<Marketplace />);
    await view.findByText("Paper & Bow");
    await fireEvent.changeText(view.getByTestId("store-search"), "mugg");
    expect(await view.findByText("Couldn't load products")).toBeOnTheScreen();
    expect(view.queryByTestId("stores-empty")).toBeNull();
    await fireEvent.press(view.getByTestId("shop-find-retry"));
    await fireEvent.press(await view.findByTestId("product-p1"));
    expect(mockPush).toHaveBeenCalledWith("/shop/product/p1");
  });

  it("never calls a failed load an empty shop", async () => {
    mockApi.stores.mockResolvedValueOnce(undefined);
    const view = await show(<Marketplace />);
    expect(await view.findByText("Couldn't load local stores")).toBeOnTheScreen();
    expect(view.queryByTestId("shop-local")).toBeNull();
    await fireEvent.press(view.getByTestId("shop-local-retry"));
    expect(await view.findByText("Paper & Bow")).toBeOnTheScreen();
  });
});

describe("a store's page", () => {
  beforeEach(() => { mockParams = { store: "s1" }; });
  it("says when it's open and what it sells", async () => {
    mockApi.products.mockResolvedValue([cards, { ...mug, stock: 0 }]);
    const view = await show(<Store />);
    expect(await view.findByText(/^Open until/)).toBeOnTheScreen();
    expect(view.getByText("$18.50. Sold out")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("product-p2"));
    expect(mockPush).toHaveBeenCalledWith("/shop/product/p2");
  });
  it("tells a store that's gone from one that didn't load", async () => {
    mockApi.store.mockResolvedValueOnce(undefined).mockResolvedValue(null);
    const view = await show(<Store />);
    await fireEvent.press(await view.findByTestId("store-retry"));
    expect(await view.findByText("This store isn't in the shop right now")).toBeOnTheScreen();
  });
});

describe("a product", () => {
  beforeEach(() => { mockParams = { id: "p1" }; });
  it("adds what they picked, and stops at what the store has", async () => {
    const view = await show(<ProductPage />);
    await fireEvent.press(await view.findByTestId("product-count-more"));
    expect(view.getByText("Only 3 left")).toBeOnTheScreen();
    await fireEvent.press(view.getByText("Add 2 to cart, $37.00"));
    expect(lines().p1).toEqual({ storeId: "s1", name: "Mug", seenCents: 1850, qty: 2 });
    await fireEvent.press(view.getByText("Add to cart, $18.50"));
    expect(view.getByText("You have all 3 they have.")).toBeOnTheScreen();
    expect(view.queryByTestId("product-add")).toBeNull();
  });
  it("can't be added once it's sold out", async () => {
    mockApi.byId.mockResolvedValue([{ ...mug, stock: 0 }]);
    const view = await show(<ProductPage />);
    expect(await view.findByText("Sold out")).toBeOnTheScreen();
    expect(view.queryByTestId("product-add")).toBeNull();
  });
});

describe("the cart", () => {
  it("uses today's price, and says what changed or is gone", async () => {
    useShopCart.setState({ lines: { p1: { storeId: "s1", name: "Mug", seenCents: 1500, qty: 5 }, p9: { storeId: "s1", name: "Old vase", seenCents: 4000, qty: 1 } } });
    const view = await show(<ShopCart />);
    expect(await view.findByText("Mug: was $15.00, now $18.50")).toBeOnTheScreen();
    expect(view.getByText("Old vase")).toBeOnTheScreen();
    expect(view.getByText("They only have 3")).toBeOnTheScreen();
    expect(view.getAllByText("$55.50").length).toBeGreaterThan(0);
    // Nothing can be ordered until they've seen that.
    await fireEvent.press(await view.findByTestId("checkout-place"));
    expect(mockShop.hold).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId("cart-changed-ok"));
    await fireEvent.press(view.getByTestId("cart-gone-remove"));
    expect(view.queryByTestId("cart-changed")).toBeNull();
    expect(Object.keys(lines())).toEqual(["p1"]);
    await fireEvent(view.getByTestId("qty-p1-less"), "longPress");
    expect(view.getByText("Your cart is empty")).toBeOnTheScreen();
  });

  it("never calls something just added gone", async () => {
    useShopCart.getState().add(mug);
    const view = await show(<ShopCart />);
    await view.findByTestId("line-p1");
    let answer: (p: Product[]) => void = () => undefined;
    mockApi.byId.mockReturnValue(new Promise((done) => { answer = done; }));
    await act(async () => { useShopCart.getState().add(cards); });
    expect(view.queryByTestId("cart-gone")).toBeNull();
    expect(view.getByTestId("shop-cart-loading")).toBeOnTheScreen();
    await act(async () => { answer([mug, cards]); });
    expect(await view.findByTestId("line-p2")).toBeOnTheScreen();
  });

  it("asks which store to keep when one trip can't reach both", async () => {
    useShopCart.setState({ lines: { p1: { storeId: "s1", name: "Mug", seenCents: 1850, qty: 1 }, p3: { storeId: "s2", name: "Ball", seenCents: 500, qty: 1 } } });
    mockApi.byId.mockResolvedValue([mug, { ...mug, id: "p3", storeId: "s2", name: "Ball", priceCents: 500 }]);
    mockApi.store.mockImplementation(async (id) => (id === "s1" ? page : { ...page, id: "s2", name: "Far Sports", lat: 33.75 }));
    const view = await show(<ShopCart />);
    await fireEvent.press(await view.findByTestId("cart-keep-s2"));
    await waitFor(() => expect(Object.keys(lines())).toEqual(["p3"]));
  });

  it("asks again when they come back, and doesn't empty the cart when that fails", async () => {
    useShopCart.getState().add(mug);
    mockApi.byId.mockResolvedValueOnce(undefined);
    const view = await show(<ShopCart />);
    expect(await view.findByText("Couldn't load your cart")).toBeOnTheScreen();
    await act(async () => { mockFocused.forEach((run) => run()); });
    expect(await view.findByTestId("line-p1")).toBeOnTheScreen();
    expect(shopCartCount(useShopCart.getState())).toBe(1);
  });
});

describe("ordering", () => {
  beforeEach(() => { useShopCart.getState().add(mug, 2); });

  it("shows the server's total, and orders exactly that", async () => {
    const view = await show(<ShopCart />);
    await fireEvent.press(await view.findByText("Place order, $45.86"));
    expect(mockShop.hold).toHaveBeenCalledWith(expect.objectContaining({ addressId: mockHome.id, seenCents: 4586, items: [{ productId: "p1", qty: 2 }] }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/shop/order/o1"));
    expect(lines()).toEqual({});
  });

  it("keeps the cart when the card doesn't go through, lets that order go, and starts a new one", async () => {
    mockShop.hold.mockResolvedValueOnce({ ok: false, orderId: "o9", code: "canceled", message: "Nothing was ordered. Your cart is still here." });
    const view = await show(<ShopCart />);
    await fireEvent.press(await view.findByText("Place order, $45.86"));
    expect(await view.findByText("Nothing was ordered. Your cart is still here.")).toBeOnTheScreen();
    expect(mockShop.cancel).toHaveBeenCalledWith("o9");
    expect(lines().p1?.qty).toBe(2);
    await fireEvent.press(view.getByTestId("checkout-place"));
    await waitFor(() => expect(mockShop.hold).toHaveBeenCalledTimes(2));
    expect(mockShop.hold.mock.calls[0]![0].requestId).not.toBe(mockShop.hold.mock.calls[1]![0].requestId);
  });

  it.each([
    [{ problem: "minimum", items_cents: 1850 }, "Add $6.50 more. The smallest order is $25.00."],
    [{ problem: "store_closed", name: "Paper & Bow" }, "Paper & Bow is closed or about to close. We'll keep your cart."],
    [{ problem: "hours", order_from: "09:00", order_until: "17:00" }, "You can order from 9 AM to 5 PM. We'll keep your cart."],
    [{ problem: "area", tax_cents: null, total_cents: null }, "We don't deliver store orders to this address yet."],
  ])("says why it can't be ordered: %j", async (over, says) => {
    mockShop.quote.mockResolvedValue(quote(over));
    const view = await show(<ShopCart />);
    expect(await view.findByText(says)).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("checkout-place"));
    expect(mockShop.hold).not.toHaveBeenCalled();
  });

  it.each([
    [[1, 2, 3, 4, 5], "Store orders go out Monday to Friday. We'll keep your cart."],
    [[1, 2, 3, 4, 5, 6], "Store orders go out Monday to Saturday. We'll keep your cart."],
    [[0, 1, 2, 3, 4, 5, 6], "We're closed today. We'll keep your cart."],
  ])("on a closed Sunday, says the days stores deliver: %j", async (days, says) => {
    jest.useFakeTimers({ now: Date.parse("2026-12-27T20:00:00Z"), doNotFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "queueMicrotask", "nextTick", "performance"] });
    forgetDays();
    Object.assign(supabase, { rpc: async (name: string) => ({ data: name === "shop_days" ? days : null, error: null, status: 200 }) });
    mockShop.quote.mockResolvedValue(quote({ problem: "closed" }));
    const view = await show(<ShopCart />);
    expect(await view.findByText(says)).toBeOnTheScreen();
    Reflect.deleteProperty(supabase, "rpc");
    jest.useRealTimers();
  });

  it("offers no button at all while ordering is off", async () => {
    mockShop.quote.mockResolvedValue(quote({ problem: "off" }));
    const view = await show(<ShopCart />);
    expect(await view.findByText("You can't order from local stores yet. We'll keep your cart.")).toBeOnTheScreen();
    expect(view.queryByTestId("checkout-place")).toBeNull();
  });

  it("can't be ordered on an old total", async () => {
    const view = await show(<ShopCart />);
    await view.findByText("Place order, $45.86");
    mockShop.quote.mockResolvedValue(null);
    await fireEvent.press(view.getByTestId("qty-p1-more"));
    await fireEvent.press(view.getByTestId("checkout-place"));
    expect(mockShop.hold).not.toHaveBeenCalled();
    expect(await view.findByText("Couldn't load the total")).toBeOnTheScreen();
  });
});

describe("an order's page", () => {
  // The shape the API really sends: items inside their store.
  const order = ({ items, ...over }: { items?: object[]; [k: string]: unknown } = {}) => readShopOrder({
    id: "o1", state: "placed", end_reason: null, line1: "1 Test Way", city: "Newport Beach", created_at: "2026-12-23T17:00:00Z", confirm_by: "2026-12-23T23:30:00Z",
    items_cents: 4599, tax_cents: 356, delivery_cents: 599, final_items_cents: null, final_tax_cents: null,
    shop_order_stores: [{ store_id: "s1", store_name: "Paper & Bow", state: "waiting", shop_order_items: items ?? [{ id: "i1", store_id: "s1", name: "Mug", price_cents: 1850, qty: 2, confirmed_qty: null, refunded_qty: 0 }, { id: "i2", store_id: "s1", name: "Card set", price_cents: 899, qty: 1, confirmed_qty: null, refunded_qty: 0 }] }], ...over,
  });
  beforeEach(() => { mockParams = { id: "o1" }; });

  it("says when they'll know, and cancels free", async () => {
    mockShop.order.mockResolvedValue({ order: order(), receipt: [{ kind: "payment", status: "held", cents: 5554 }] });
    const view = await show(<ShopOrderPage />);
    expect(await view.findByText("You'll know by 3:30 PM. You only pay for what's coming.")).toBeOnTheScreen();
    expect(view.getByText("Held on your card")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("shop-order-cancel"));
    mockShop.cancel.mockResolvedValueOnce("That didn't cancel. Try again.");
    await fireEvent.press(view.getByTestId("shop-cancel-yes"));
    expect(await view.findByText("That didn't cancel. Try again.")).toBeOnTheScreen();
    mockShop.order.mockResolvedValue({ order: order({ state: "canceled", end_reason: "customer" }), receipt: [] });
    await fireEvent.press(view.getByTestId("shop-cancel-yes"));
    expect(await view.findByText(/^You canceled this\. You weren't charged\./)).toBeOnTheScreen();
    expect(view.queryByTestId("shop-order-price")).toBeNull();
  });

  it("shows what's coming, what's out, what they paid, and what came back", async () => {
    mockShop.order.mockResolvedValue({
      order: order({ state: "confirmed", final_items_cents: 1850, final_tax_cents: 143, items: [{ id: "i1", store_id: "s1", name: "Mug", price_cents: 1850, qty: 2, confirmed_qty: 1, refunded_qty: 0 }, { id: "i2", store_id: "s1", name: "Card set", price_cents: 899, qty: 1, confirmed_qty: 0, refunded_qty: 0 }] }),
      receipt: [{ kind: "payment", status: "captured", cents: 2592 }, { kind: "refund", status: "pending", cents: 500 }],
    });
    const view = await show(<ShopOrderPage />);
    expect(await view.findByText("1 × Mug")).toBeOnTheScreen();
    expect(view.getByText("They only had 1 of 2")).toBeOnTheScreen();
    expect(view.getByText("Out")).toBeOnTheScreen();
    expect(view.getByText("Paid")).toBeOnTheScreen();
    expect(view.getByText("$25.92")).toBeOnTheScreen();
    expect(view.getByText("Refund on its way")).toBeOnTheScreen();
    expect(view.queryByTestId("shop-order-cancel")).toBeNull();
  });

  it.each([
    ["waiting", "Your order is confirmed"], ["on_the_way", "On its way"], ["problem", "There's a problem with your delivery"], ["closed", "This order is closed"],
  ])("follows the driver: %s", async (delivery, title) => {
    mockShop.order.mockResolvedValue({ order: order({ state: "confirmed", delivery }), receipt: [{ kind: "payment", status: "captured", cents: 2592 }] });
    expect(await (await show(<ShopOrderPage />)).findByText(title)).toBeOnTheScreen();
  });
  it("takes a rating once it's delivered, and only then", async () => {
    const at = new Date(Date.now() - 86_400_000).toISOString();
    const stores = [{ store_id: "s1", store_name: "Paper & Bow", state: "confirmed", rating: null, shop_order_items: [] }, { store_id: "s2", store_name: "Had Nothing", state: "declined", rating: null, shop_order_items: [] }];
    mockShop.order.mockResolvedValue({ order: order({ shop_order_stores: stores, state: "confirmed", delivery: "on_the_way" }), receipt: [] });
    expect((await show(<ShopOrderPage />)).queryByText(/^How was/)).toBeNull();
    mockShop.order.mockResolvedValue({ order: order({ shop_order_stores: stores, state: "confirmed", delivery: "delivered", delivered_at: at }), receipt: [] });
    const view = await show(<ShopOrderPage />);
    expect(await view.findByText("How was Paper & Bow?")).toBeOnTheScreen();
    expect(view.queryByText("How was Had Nothing?")).toBeNull();
    await fireEvent.press(view.getByLabelText("4 stars"));
    await fireEvent.changeText(view.getByTestId(/-note$/), "Lovely wrapping");
    mockShop.rate.mockResolvedValueOnce("That didn't save. Try again.");
    await fireEvent.press(view.getByTestId(/-send$/));
    expect(await view.findByText("That didn't save. Try again.")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId(/-send$/));
    expect(mockShop.rate).toHaveBeenLastCalledWith("o1", "s1", 4, "Lovely wrapping");
    expect(await view.findByText(/4 stars\. Thank you\./)).toBeOnTheScreen();
    mockShop.order.mockResolvedValue({ order: order({ shop_order_stores: stores, state: "confirmed", delivery: "delivered", delivered_at: "2026-01-01T00:00:00Z" }), receipt: [] });
    expect((await show(<ShopOrderPage />)).queryByText(/^How was/)).toBeNull();
  });
  it("says it came only when the driver said so", async () => {
    mockShop.order.mockResolvedValue({ order: order({ state: "confirmed", delivery: "delivered", delivered_at: "2026-12-20T23:30:00Z" }), receipt: [] });
    const view = await show(<ShopOrderPage />);
    expect(await view.findByText("Delivered")).toBeOnTheScreen();
    expect(view.getByText("It came Sun, Dec 20 · 3:30 PM.")).toBeOnTheScreen();
  });

  it("asks again about a card nobody confirmed, once", async () => {
    mockShop.order.mockResolvedValue({ order: order({ state: "placing" }), receipt: [] });
    const view = await show(<ShopOrderPage />);
    expect(await view.findByText("Finishing your order")).toBeOnTheScreen();
    expect(mockShop.confirm).toHaveBeenCalledTimes(1);
  });

  it("tells a lost connection from an order that isn't there", async () => {
    mockShop.order.mockResolvedValueOnce(undefined).mockResolvedValue(null);
    const view = await show(<ShopOrderPage />);
    await fireEvent.press(await view.findByTestId("shop-order-retry"));
    expect(await view.findByText("We can't find that order")).toBeOnTheScreen();
  });
  it("never reads a price it wasn't given", () => {
    expect(readQuote({ items_cents: 100, delivery_cents: 599, problem: null, total_cents: null })?.problem).toBe("area");
    expect(readQuote({ items_cents: 100, delivery_cents: 599, problem: "new reason", total_cents: 699 })?.problem).toBe("off");
    expect(readQuote(null)).toBeNull();
    expect(readShopOrder({ id: "o", state: "odd" })).toBeNull();
  });
});

it("a store order isn't \"Nothing on the way\"", async () => {
  mockShop.list.mockResolvedValue([readShopOrder({ id: "o1", state: "placed", created_at: "2026-12-23T17:00:00Z", items_cents: 1850, tax_cents: 143, delivery_cents: 599, shop_order_stores: [{ store_id: "s1", store_name: "Paper & Bow", state: "waiting" }] })]);
  useActivity.setState({ items: [], status: "ready", live: true });
  const view = await show(<Orders />);
  await fireEvent.press(await view.findByText("Paper & Bow"));
  expect(mockPush).toHaveBeenCalledWith("/shop/order/o1");
  expect(view.queryByText("Nothing on the way")).toBeNull();
  await fireEvent.press(view.getByTestId("orders-tab-completed"));
  expect(view.getByText("No finished orders yet")).toBeOnTheScreen();
  mockShop.list.mockResolvedValue([readShopOrder({ id: "o1", state: "confirmed", delivery: "delivered", created_at: "2026-12-23T17:00:00Z", items_cents: 1850, tax_cents: 143, delivery_cents: 599, shop_order_stores: [{ store_id: "s1", store_name: "Paper & Bow", state: "confirmed" }] })]);
  const later = await show(<Orders />);
  await fireEvent.press(later.getByTestId("orders-tab-completed"));
  expect(await later.findByText(/^Delivered · /)).toBeOnTheScreen();
});

describe("the rules", () => {
  it("never reads a missing price as free", () => {
    const row = { id: "p", store_id: "s", name: "Mug", price_cents: 100, stock: null, image_url: "http://x.test/a.png" };
    expect(readProduct(row)).toMatchObject({ priceCents: 100, stock: null, imageUrl: null });
    for (const price_cents of [null, 0, -5, "100"]) expect(readProduct({ ...row, price_cents })).toBeNull();
  });
  it("measures one trip", () => {
    expect(milesBetween({ lat: 33.6214, lng: -117.9017 }, { lat: 33.6063, lng: -117.8896 })).toBeCloseTo(1.25, 1);
    expect(oneTrip([])).toBe(true);
    expect(oneTrip([page, { lat: 33.75, lng: -117.9 }])).toBe(false);
  });
  it("keeps a cart within the limit", () => {
    useShopCart.getState().add(cards, 50);
    expect(lines().p2?.qty).toBe(20);
    expect(checkCart(lines(), [cards], [page]).subtotalCents).toBe(18000);
    useShopCart.getState().set("nope", 3);
    expect(Object.keys(lines())).toEqual(["p2"]);
  });
});
