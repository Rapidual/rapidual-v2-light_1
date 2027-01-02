import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockRpc = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a), storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://local.test/${p}` } }) }) } } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }), useLocalSearchParams: () => ({}), useFocusEffect: jest.fn() }));

import { hoursLines } from "@/admin/sameday/BranchCard";
import { BuyForm, toBuy } from "@/admin/sameday/BuyForm";
import { readQueue, type OpsOrder } from "@/admin/sameday/data";
import { chainOf, matches } from "@/admin/sameday/images";
import { OrderCard, badge } from "@/admin/sameday/OrderCard";

const item = (id: string, over = {}) => ({ id, name: `Item ${id}`, detail: null, image_path: null, price_cents: 1000, qty: 2, confirmed: null, refunded: 0, line_cents: null, replaces: null, sku: id.toUpperCase(), url: null, offer: null, ...over });
const row = (over = {}, items: unknown[] = [item("a")], store = {}) => ({
  id: "11111111-1111-4111-8111-111111111111", state: "placed", delivery: null, placed_at: "2026-12-28T18:00:00Z", start_by: "2026-12-28T19:30:00Z", started_at: "2026-12-28T18:05:00Z", mine: true, deliver_on: "2026-12-28", with_laundry: false, customer: "Sam", phone: "9495550100", address: "1 Main St",
  held_cents: 5000, paid_cents: 0, refunded_cents: 0, delivery_cents: 599, payment: "held", live_money: false, failure: null, driver: null, stores: [{ id: "s1", chain_id: "target", name: "Target", logo_path: null, branch: "2 Test Way", state: "waiting", room_cents: 4401, cleared_cents: null, receipt_cents: null, pickup_number: null, pickup_name: null, ready_at: null, items, ...store }], ...over,
});
const read = (...a: Parameters<typeof row>): OpsOrder => readQueue({ waiting_for_payment: 1, orders: [row(...a)] })!.orders[0]!;
beforeEach(() => { jest.clearAllMocks(); mockRpc.mockResolvedValue({ data: null, error: null }); });

it("warns in every order that has no real money behind it, and only then", async () => {
  const test = await render(<OrderCard order={read()} onChange={async () => undefined} />);
  expect(screen.getByTestId("test-order")).toHaveTextContent(/TEST ORDER.*Don't buy anything/);
  await test.rerender(<OrderCard order={read({ live_money: true })} onChange={async () => undefined} />);
  expect(screen.queryByTestId("test-order")).toBeNull();
});

it("buys the swaps they said yes to, and nothing that's out", () => {
  const { stores } = read({}, [item("a", { offer: "approved" }), item("b", { offer: "skipped" }), item("c"), item("d", { replaces: "a" })]);
  expect(toBuy(stores[0]!).map((i) => i.id)).toEqual(["c", "d"]);
});

it("checks the store's total first, and says the server's own words when it doesn't fit", async () => {
  const o = read(), done = jest.fn(async () => undefined);
  await render(<BuyForm order={o} store={o.stores[0]!} onDone={done} />);
  expect(screen.queryByTestId("ops-log")).toBeNull();
  mockRpc.mockResolvedValueOnce({ data: null, error: { hint: "said", message: "That's $1.00 more than we're holding." } });
  await fireEvent.changeText(screen.getByTestId("ops-total"), "45.01");
  await fireEvent.press(screen.getByTestId("ops-check"));
  expect(await screen.findByText("That's $1.00 more than we're holding.")).toBeOnTheScreen();
  expect(mockRpc).toHaveBeenCalledWith("ops_clear_total", { p_order: o.id, p_store: "s1", p_total_cents: 4501 });
  expect(done).not.toHaveBeenCalled();
});

it("sends the receipt as it was typed, to the cent", async () => {
  const o = read({}, [item("a")], { cleared_cents: 2155 });
  await render(<BuyForm order={o} store={o.stores[0]!} onDone={async () => undefined} />);
  await fireEvent.changeText(screen.getByTestId("ops-price-a"), "19.98");
  await fireEvent.press(screen.getByTestId("ops-log"));
  // No tax yet, so nothing goes.
  expect(mockRpc).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByTestId("ops-tax"), "1.55");
  await fireEvent.changeText(screen.getByTestId("ops-number"), "1187-42");
  await act(async () => { await fireEvent.press(screen.getByTestId("ops-log")); });
  expect(mockRpc).toHaveBeenCalledWith("ops_log_receipt", { p_order: o.id, p_store: "s1", p_lines: [{ id: "a", qty: 2, cents: 1998 }], p_tax_cents: 155, p_total_cents: 2153, p_pickup_number: "1187-42", p_pickup_name: "Rapidual", p_receipt_path: null });
});

it("won't let anyone buy while the customer is deciding", async () => {
  const o = read({}, [item("a", { offer: "asked" })]);
  await render(<BuyForm order={o} store={o.stores[0]!} onDone={async () => undefined} />);
  expect(screen.getByTestId("ops-waiting")).toBeOnTheScreen();
  expect(screen.queryByTestId("ops-check")).toBeNull();
  expect(badge(o).label).toBe("Waiting on the customer");
});

it("says what each order needs next", () => {
  const said = (over = {}, store = {}) => badge(read(over, undefined, store)).label;
  expect(said({ started_at: null })).toBe("Buy this");
  expect(said({ state: "confirmed" }, { state: "confirmed" })).toBe("Charging the card");
  expect(said({ state: "confirmed", failure: "declined" }, { state: "confirmed" })).toBe("Charge failed");
  expect(said({ state: "confirmed", payment: "captured" }, { state: "confirmed" })).toBe("Waiting on the store");
  expect(said({ state: "confirmed", payment: "captured", delivery: "waiting" }, { state: "confirmed", ready_at: "x" })).toBe("Needs a driver");
});

it("finds whose logo and whose photo a file is, by its name", () => {
  const chains = [["target", "Target"], ["cvs", "CVS"], ["best_buy", "Best Buy"], ["home_depot", "The Home Depot"], ["dicks", "Dick's Sporting Goods"]].map(([id, name]) => ({ id: id!, name: name! }));
  expect(["target.png", "Best-Buy_logo.PNG", "The Home Depot.jpg", "cvs.png", "Dicks Sporting Goods.png", "logo.png", "walmart.png", "sephora-1.png"].map((f) => chainOf(f, [...chains, { id: "sephora", name: "Sephora" }]))).toEqual(["target", "best_buy", "home_depot", "cvs", "dicks", null, null, "sephora"]);
  expect([matches("A1.png", "a1"), matches("A10.png", "A1")]).toEqual([true, false]);
});

it("puts days with the same hours together", () => {
  const h = (weekday: number, opens: string, closes: string) => ({ weekday, opens, closes });
  expect(hoursLines([h(0, "10:00", "20:00"), ...[1, 2, 3, 4, 5].map((d) => h(d, "08:00", "21:30"))])).toEqual(["Mon to Fri 8 AM to 9:30 PM", "Sat closed", "Sun 10 AM to 8 PM"]);
});
