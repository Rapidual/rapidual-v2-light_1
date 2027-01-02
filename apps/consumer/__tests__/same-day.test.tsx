import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react-native";

const mockPush = jest.fn(), mockReplace = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn(), replace: mockReplace, setParams: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]),
}));
jest.mock("@/lib/live", () => ({ currentUserId: async () => "u1", ownerId: async () => "u1" }));
const mockHold = jest.fn(), mockConfirm = jest.fn(async () => true);
jest.mock("@/lib/payments", () => ({ holdForSameDay: (...a: unknown[]) => mockHold(...a), confirmShopHold: (...a: unknown[]) => mockConfirm(...(a as [])) }));
const mockRpc = jest.fn();
const mockInvoke = jest.fn();
let mockTables: Record<string, unknown> = {};
jest.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...a: unknown[]) => { const q = Object.assign(Promise.resolve(mockRpc(...a)), { setHeader: () => q }); return q; },
    functions: { invoke: (...a: unknown[]) => mockInvoke(...a) },
    storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://local.test/${p}` } }), createSignedUrl: async () => ({ data: null }) }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "is", "in", "order", "limit", "setHeader", "not", "ilike"]) q[m] = () => q;
      const answer = () => ({ data: mockTables[table] ?? null, error: table in mockTables ? null : { message: "x" } });
      q.maybeSingle = async () => answer();
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok);
      return q;
    },
  },
}));

import Shop from "../app/(tabs)/marketplace";
import ChainPage from "../app/shop/[chain]";
import CartPage from "../app/shop/cart";
import OrderPage, { heading } from "../app/shop/order/[id]";
import { AddToLaundryRun } from "@/sameday/LaundryRun";
import { forgetCart, useCart, cartCents, cartCount } from "@/sameday/cart";
import { readOrder, readQuote, readShop, type Order } from "@/sameday/data";
import { Logo } from "@/sameday/parts";
import { stepOf } from "@/sameday/Progress";
import { forgetSameDay, refreshShop, useStoresShown } from "@/sameday/useSameDay";
import { hoursWords, reasonFor, whenInside } from "@/sameday/words";

const shop = (over = {}) => ({ on: true, logos: true, open: true, day_off: false, order_from: "08:00", cutoff: "16:00", delivery_cents: 599, bundle_cents: 399, minimum_cents: 1500, cap_cents: 25000, max_retailers: 2, waiting_for_pharmacy: false, chains: [{ id: "target", name: "Target", category: "Everyday", logo_path: "logos/t.png", items: 3 }], ...over });
const line = (id: string, over = {}) => ({ id, store_id: "s1", name: `Item ${id}`, detail: null, image_path: `items/target/${id}.png`, price_cents: 1000, qty: 1, confirmed_qty: null, refunded_qty: 0, line_cents: null, replaces: null, ...over });
const order = (over = {}, lines: unknown[] = [line("a"), line("b")], store = {}) => ({
  id: "o1", state: "placed", end_reason: null, delivery: null, delivered_at: null, created_at: "2026-12-28T18:00:00Z", deliver_on: "2026-12-28", ops_started_at: null, laundry_order_id: null, line1: "1 Main St", city: "Irvine",
  items_cents: 2000, tax_cents: 155, delivery_cents: 599, buffer_cents: 500, final_items_cents: null, final_tax_cents: null, shop_swap_offers: [], shop_order_stores: [{ store_id: "s1", store_name: "Target", state: "waiting", ready_at: null, shop_order_items: lines, ...store }], ...over,
});
let answers: Record<string, unknown> = {};
beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: "o1" }; mockTables = {}; answers = { same_day_shop: shop(), my_laundry_run: null, shop_receipt: [], shop_tracking: null };
  mockRpc.mockImplementation(async (name: string) => (name in answers ? { data: answers[name], error: null, status: 200 } : { data: null, error: { message: "x" }, status: 500 }));
  forgetSameDay(); forgetCart();
});

describe("what the server says", () => {
  it("shows a logo when there is one, and none when logos are off", () => {
    expect(readShop(shop())?.chains[0]?.logo).toBe("https://local.test/logos/t.png");
    expect(readShop(shop({ logos: false }))?.chains[0]?.logo).toBeNull();
    expect(readShop({ on: true })).toBeNull();
  });
  it("treats a reason it doesn't know as one it can't order past", () => {
    const quote = { items_cents: 1, tax_cents: 1, delivery_cents: 1, buffer_cents: 1, total_cents: 1, hold_cents: 1, deliver_on: "2026-12-28" };
    expect(readQuote({ ...quote, problem: "brand-new" })?.problem).toBe("off");
    expect(readQuote({ ...quote, problem: null })?.problem).toBeNull();
    expect(readQuote({ ...quote, hold_cents: undefined })).toBeNull();
    expect(readQuote({ ...quote, code: "COAST", delivery_off_cents: 599 })).toMatchObject({ code: "COAST", codeOffCents: 599, codeSays: null });
    expect(readQuote({ ...quote, code_say: "That code has ended." })).toMatchObject({ code: null, codeOffCents: 0, codeSays: "That code has ended." });
  });
  it("says the hours and reasons from its settings", () => {
    const s = readShop(shop())!;
    expect(hoursWords(s)).toBe("Order by 4 PM, get it today");
    expect(hoursWords(readShop(shop({ open: false }))!)).toBe("Orders open at 8 AM. The last is at 4 PM.");
    const q = readQuote({ items_cents: 900, tax_cents: 1, delivery_cents: 1, buffer_cents: 1, total_cents: 1, hold_cents: 1, deliver_on: "2026-12-28", problem: "minimum", minimum_cents: 1500 })!;
    expect(reasonFor(q, s)).toBe("Add $6.00 more. The smallest order is $15.");
    expect(whenInside("2026-12-29", false, Date.parse("2026-12-28T18:00:00Z"))).toBe("tomorrow");
    expect(whenInside("2026-12-31", true, Date.parse("2026-12-28T18:00:00Z"))).toMatch(/^Thu.*, with your laundry$/);
  });
});

describe("the cart", () => {
  const item = { id: "i1", chainId: "target", name: "Mug", detail: null, category: "Kitchen", priceCents: 1200, image: "x", maxQty: 2 };
  it("stops at the most we can buy, and empties for the next person", () => {
    useCart.getState().set(item, 5);
    expect([cartCount(useCart.getState()), cartCents(useCart.getState())]).toEqual([2, 2400]);
    useCart.getState().door({ gateCode: "4411" });
    forgetCart();
    expect(useCart.getState()).toMatchObject({ lines: {}, gateCode: "" });
  });
  it("won't take a third store", async () => {
    answers.same_day_shop = shop({ max_retailers: 2, chains: [{ id: "target", name: "Target", category: "Everyday", logo_path: "logos/t.png", items: 3 }, { id: "cvs", name: "CVS", category: "Pharmacy", logo_path: "logos/c.png", items: 1 }, { id: "sephora", name: "Sephora", category: "Beauty", logo_path: "logos/s.png", items: 1 }] });
    mockParams = { chain: "sephora" };
    mockTables.chain_items = [{ id: "s1", chain_id: "sephora", name: "Lipstick", detail: null, category: "Beauty", price_cents: 1800, image_path: "items/sephora/lip.png", max_qty: 2 }];
    useCart.getState().set({ ...item, chainId: "target" }, 1);
    useCart.getState().set({ id: "c1", chainId: "cvs", name: "Soap", priceCents: 400, maxQty: 2 }, 1);
    await refreshShop();
    await render(<ChainPage />);
    await fireEvent.press(await screen.findByTestId("add-s1"));
    expect(useCart.getState().lines.s1).toBeUndefined();
  });
  it("repeats the Costco line at checkout, and leaves it off other carts", async () => {
    answers.same_day_shop = shop({ chains: [{ id: "costco", name: "Costco", category: "Everyday", logo_path: null, items: 1 }] });
    mockTables.chain_items = [{ id: "c1", chain_id: "costco", name: "Water", detail: null, category: "Drinks", price_cents: 500, image_path: "items/costco/water.png", max_qty: 2 }];
    useCart.getState().set({ id: "c1", chainId: "costco", name: "Water", priceCents: 500, maxQty: 2 }, 1);
    const costco = await render(<CartPage />);
    expect(await screen.findByTestId("costco-note")).toHaveTextContent(/No membership is needed/);
    await costco.unmount();
    forgetCart();
    answers.same_day_shop = shop();
    mockTables.chain_items = [{ id: "i1", chain_id: "target", name: "Mug", detail: null, category: "Kitchen", price_cents: 1200, image_path: "items/target/mug.png", max_qty: 2 }];
    useCart.getState().set(item, 1);
    await render(<CartPage />);
    expect(await screen.findByTestId("cart-screen")).toBeOnTheScreen();
    expect(screen.queryByTestId("costco-note")).toBeNull();
  });
  it("names an item that's no longer for sale, and takes it out", async () => {
    useCart.getState().set(item, 1);
    mockTables.chain_items = [];
    await render(<CartPage />);
    expect(await screen.findByTestId("cart-gone")).toHaveTextContent(/Mug/);
    await fireEvent.press(screen.getByTestId("cart-gone-remove"));
    expect(await screen.findByTestId("cart-empty")).toBeOnTheScreen();
  });
});

describe("Shop", () => {
  it("shows the stores, and says we aren't them", async () => {
    mockTables.chain_items = [];
    await render(<Shop />);
    expect(await screen.findByTestId("store-target")).toBeOnTheScreen();
    expect(screen.getByTestId("not-affiliated")).toHaveTextContent("Independent delivery service");
    expect(screen.getByTestId("pharmacy")).toBeOnTheScreen();
  });
  it("has no Shop tab, search bar, or button when the server says there's no store, and remembers it", async () => {
    forgetSameDay();
    const { result } = await renderHook(() => useStoresShown());
    expect(result.current).toBe(true);
    answers.same_day_shop = shop({ on: false, chains: [] });
    await act(async () => { await refreshShop(); });
    expect(result.current).toBe(false);
    expect(JSON.parse((await AsyncStorage.getItem("rapidual.no-stores")) ?? "{}")).toMatchObject({ state: { none: true } });
    answers.same_day_shop = shop();
    await act(async () => { await refreshShop(); });
    expect(result.current).toBe(true);
    // No answer isn't a no.
    delete answers.same_day_shop;
    await act(async () => { await refreshShop(); });
    expect(result.current).toBe(true);
  });
  it("offers laundry when no store is open", async () => {
    answers.same_day_shop = shop({ on: false, chains: [] });
    await render(<Shop />);
    expect(await screen.findByTestId("shop-soon")).toHaveTextContent(/No stores are open here right now/);
  });
  it("draws a store with 500 things a few at a time, and finds the last one by name", async () => {
    mockParams = { chain: "target" };
    mockTables.chain_items = Array.from({ length: 500 }, (_, i) => ({ id: `i${i}`, chain_id: "target", name: `Thing ${i} end`, detail: null, category: "Popular", price_cents: 100, image_path: `items/target/${i}.png`, max_qty: 5 }));
    await render(<ChainPage />);
    expect(await screen.findByTestId("item-i0")).toBeOnTheScreen();
    const drawn = () => screen.queryAllByTestId(/^item-i\d+$/).length;
    expect(drawn()).toBe(24);
    const page = screen.getByTestId("store-screen");
    await fireEvent(page, "layout", { nativeEvent: { layout: { height: 800 } } });
    await fireEvent(page, "contentSizeChange", 393, 3000);
    // Far from the end, nothing is added. Near it, the next few are.
    expect(drawn()).toBe(24);
    await fireEvent(page, "scroll", { nativeEvent: { contentOffset: { y: 1200 } } });
    expect(drawn()).toBe(48);
    await fireEvent.changeText(screen.getByLabelText("Search Target"), "Thing 499 end");
    expect(screen.getByTestId("item-i499")).toBeOnTheScreen();
    expect(drawn()).toBe(1);
  });
  it("tells a Costco shopper the price and that no membership is needed", async () => {
    answers.same_day_shop = shop({ chains: [{ id: "costco", name: "Costco", category: "Everyday", logo_path: null, items: 1 }] });
    mockParams = { chain: "costco" };
    mockTables.chain_items = [{ id: "c1", chain_id: "costco", name: "Water", detail: null, category: "Drinks", price_cents: 500, image_path: "items/costco/water.png", max_qty: 2 }];
    await render(<ChainPage />);
    expect(await screen.findByTestId("costco-note")).toHaveTextContent("Prices may be higher than in the warehouse. No membership is needed.");
  });
  it("says the shop is closed, and won't add another", async () => {
    answers.same_day_shop = shop({ open: false });
    mockParams = { chain: "target" };
    mockTables.chain_items = [{ id: "i1", chain_id: "target", name: "Mug", detail: null, category: "Kitchen", price_cents: 1200, image_path: "items/target/mug.png", max_qty: 2 }];
    await render(<ChainPage />);
    expect(await screen.findByTestId("shop-closed")).toHaveTextContent(/Orders open at 8 AM.*We'll keep your cart/);
    expect(screen.getByTestId("add-i1")).toBeDisabled();
  });
  it("puts the name in the tile when there's no logo", async () => {
    await render(<Logo name="Target" url={null} width={100} height={96} />);
    expect(screen.getByText("Target")).toBeOnTheScreen();
    expect(screen.queryByTestId("retailer-logo")).toBeNull();
  });
  it("puts a logo on white, so a black mark still reads", async () => {
    await render(<Logo name="Sephora" url="https://local.test/logos/sephora-1.png" width={100} height={96} />);
    expect(screen.getByTestId("retailer-logo")).toBeOnTheScreen();
    expect(screen.getByLabelText("Sephora")).toHaveStyle({ backgroundColor: "#FFFFFF" });
  });
});

describe("adding to a laundry run", () => {
  it("shows only on the laundry it rides with, and picks that trip", async () => {
    answers.my_laundry_run = { order_id: "l1", date: "2026-12-29", kind: "laundry_pickup", chains: ["target"], fee_cents: 399, usual_cents: 599 };
    const other = await render(<AddToLaundryRun orderId="l2" />);
    await act(async () => undefined);
    expect(screen.queryByTestId("laundry-run")).toBeNull();
    await other.rerender(<AddToLaundryRun orderId="l1" />);
    expect(await screen.findByTestId("laundry-run")).toHaveTextContent(/\$3\.99 delivery, not \$5\.99/);
    await fireEvent.press(screen.getByTestId("run-target"));
    expect(useCart.getState().bundle).toBe(true);
    expect(mockPush).toHaveBeenCalledWith("/shop/target");
  });
});

describe("an order", () => {
  const read = (over = {}, lines?: unknown[], store = {}) => readOrder(order(over, lines, store))!;
  it("says where it is, and never says it's moving when it isn't", () => {
    expect(heading(read()).title).toBe("We've got your order");
    expect(heading(read({ ops_started_at: "2026-12-28T18:10:00Z" })).title).toBe("We're buying your order");
    expect(heading(read({ state: "confirmed" }, undefined, { state: "confirmed" })).body).toBe("The store is getting it ready for your driver.");
    expect(heading(read({ state: "canceled", end_reason: "late" })).body).toMatch(/^We couldn't get to this in time.*You weren't charged/);
    const steps = (o: Order) => stepOf(o);
    expect([steps(read()), steps(read({ state: "confirmed" })), steps(read({ state: "confirmed", delivery: "on_the_way" })), steps(read({ state: "confirmed", delivery: "delivered" })), steps(read({ state: "confirmed", delivery: "problem" })), steps(read({ state: "canceled" }))]).toEqual([0, 1, 2, 3, null, null]);
  });
  it("asks about a swap, and one tap answers it", async () => {
    const offer = { id: "f1", item_id: "a", name: "Close one", detail: "12 oz", image_path: "items/target/c.png", price_cents: 1100, qty: 1, status: "asked", answer_by: "2026-12-28T18:40:00Z" };
    mockTables.shop_orders = order({ ops_started_at: "2026-12-28T18:10:00Z", shop_swap_offers: [offer] });
    answers.answer_swap = "approved";
    await render(<OrderPage />);
    expect(await screen.findByTestId("swap-f1")).toHaveTextContent(/Item a is out.*Tell us by 10:40 AM.*Close one.*\$1\.00 more, plus tax/);
    await fireEvent.press(screen.getByTestId("swap-yes"));
    expect(mockRpc).toHaveBeenCalledWith("answer_swap", { p_offer: "f1", p_yes: true });
    // It's being bought, so it can't be canceled out from under them.
    expect(screen.queryByTestId("order-cancel")).toBeNull();
  });
  it("shows the receipt, what was out, and what was released", async () => {
    mockTables.shop_orders = order({ state: "confirmed", ops_started_at: "x", final_items_cents: 950, final_tax_cents: 74 }, [line("a", { confirmed_qty: 1, line_cents: 950 }), line("b", { confirmed_qty: 0, line_cents: 0 })], { state: "confirmed", ready_at: "x" });
    answers.shop_receipt = [{ kind: "payment", status: "captured", cents: 1623 }];
    await render(<OrderPage />);
    expect(await screen.findByTestId("order-price")).toHaveTextContent(/Receipt.*\$9\.50.*\$0\.74.*\$5\.99.*You paid\$16\.23/);
    expect(screen.getByTestId("order-released")).toHaveTextContent(/We held \$32\.54/);
    expect(screen.getByTestId("order-line-b")).toHaveTextContent(/You won't pay for this.*Out/);
  });
  it("tells the server the card went through, if the app closed before it could", async () => {
    mockTables.shop_orders = order({ state: "placing" });
    await render(<OrderPage />);
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith("o1"));
    expect(await screen.findByText("Finishing your order")).toBeOnTheScreen();
    expect(mockConfirm).toHaveBeenCalledTimes(1);
  });
  it("cancels only after a yes", async () => {
    mockTables.shop_orders = order();
    answers.cancel_shop_order = null;
    await render(<OrderPage />);
    await fireEvent.press(await screen.findByTestId("order-cancel"));
    expect(mockRpc.mock.calls.some(([n]) => /cancel/.test(n))).toBe(false);
    await fireEvent.press(screen.getByTestId("cancel-order-yes"));
    expect(mockRpc.mock.calls.some(([n]) => /cancel/.test(n))).toBe(true);
  });
});
