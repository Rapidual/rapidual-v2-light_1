import { act, fireEvent, render, screen } from "@testing-library/react-native";

const mockRpc = jest.fn(), mockItems = jest.fn(), mockPush = jest.fn(), mockRating = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a), from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }), storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: p } }) }) } } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), useFocusEffect: jest.fn() }));
jest.mock("@/data/repo", () => ({ submitRating: (...a: unknown[]) => mockRating(...a) }));
jest.mock("@/sameday/data", () => ({ ...jest.requireActual("@/sameday/data"), fetchItemsById: (...a: unknown[]) => mockItems(...a) }));

import { RateIt } from "@/saved/RateIt";
import { PLAIN, careLine, doorLine, doorNote, readDetails } from "@/saved/data";
import { repeatOrder } from "@/saved/repeat";
import { forgetCart, useCart } from "@/sameday/cart";
import type { Order, OrderLine } from "@/sameday/data";

const line = (id: string, over: Partial<OrderLine> = {}): OrderLine => ({ id, storeId: "s", itemId: `item-${id}`, name: id, detail: null, image: null, priceCents: 1000, qty: 2, bought: 2, refunded: 0, lineCents: null, replaces: null, ...over });
const order = (lines: OrderLine[]) => ({ lines }) as unknown as Order;
const forSale = (id: string, priceCents = 1000, maxQty = 4) => ({ id: `item-${id}`, chainId: "target", name: id, detail: null, category: "Home", priceCents, image: "x", maxQty });
beforeEach(() => { jest.clearAllMocks(); forgetCart(); mockRpc.mockResolvedValue({ data: null, error: null }); });

describe("ordering again", () => {
  it("brings back what they asked for at the price they paid, so the cart can say what changed", async () => {
    mockItems.mockResolvedValue([forSale("mug", 1200), forSale("bowl", 1000, 1)]);
    expect(await repeatOrder(order([line("mug"), line("bowl")]), true)).toBeNull();
    const { lines, bundle } = useCart.getState();
    expect(lines["item-mug"]).toMatchObject({ qty: 2, seenCents: 1000 });
    expect(lines["item-bowl"]).toMatchObject({ qty: 1 });
    expect(bundle).toBe(true);
  });
  it("uses the swap only when the first one is gone", async () => {
    const lines = [line("red", { bought: 0 }), line("green", { replaces: "red" })];
    mockItems.mockResolvedValue([forSale("red"), forSale("green")]);
    await repeatOrder(order(lines), false);
    expect(Object.keys(useCart.getState().lines)).toEqual(["item-red"]);
    forgetCart();
    mockItems.mockResolvedValue([forSale("green")]);
    await repeatOrder(order(lines), false);
    expect(Object.keys(useCart.getState().lines)).toEqual(["item-green"]);
  });
  it("leaves the cart alone when nothing is sold anymore, or it can't tell", async () => {
    mockItems.mockResolvedValue([]);
    expect(await repeatOrder(order([line("mug")]), true)).toContain("sold anymore");
    mockItems.mockResolvedValue(undefined);
    expect(await repeatOrder(order([line("mug")]), true)).toContain("didn't load");
    expect(useCart.getState()).toMatchObject({ lines: {}, bundle: false });
  });
});

describe("how it went", () => {
  it("sends on the first tap, and a low one offers help", async () => {
    await render(<RateIt kind="store" id="o1" />);
    await act(async () => { await fireEvent.press(screen.getByTestId("rate-store-star-2")); });
    expect(mockRpc).toHaveBeenCalledWith("rate_shop_order", { p_order: "o1", p_stars: 2 });
    await fireEvent.press(screen.getByTestId("rate-help"));
    expect(mockPush).toHaveBeenCalledWith("/shop/report/o1");
  });
  it("says so when it didn't save, and never thanks them for it", async () => {
    mockRating.mockResolvedValue(false);
    await render(<RateIt kind="laundry" id="o2" />);
    await act(async () => { await fireEvent.press(screen.getByTestId("rate-laundry-star-5")); });
    expect(screen.getByTestId("rate-error")).toBeOnTheScreen();
    expect(screen.queryByText(/Thanks/)).toBeNull();
  });
});

it("says what's saved in a few plain words, and nothing for the usual", () => {
  expect([doorLine(PLAIN), careLine(PLAIN), doorNote(PLAIN)]).toEqual(["", "", ""]);
  const d = readDetails({ entry: "guard", gate_code: "12", handoff: "doorman", spot: "Side door", note: "", detergent: "scent_free", water: "cold", hang_dry: true });
  expect(doorLine(d)).toBe("Guard gate, code 12. Leave it with the doorman. Side door");
  expect(careLine(d)).toBe("No scent, cold wash, hang dry");
  expect(doorNote(d)).toBe("Guard gate. Side door");
  expect(readDetails({ entry: "moat", detergent: "hypoallergenic", water: "hot" })).toEqual(PLAIN);
});
