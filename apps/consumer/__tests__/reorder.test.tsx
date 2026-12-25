import { Linking } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";
import { reorderBags, reorderStores, canReorder } from "@/lib/reorder";
import type { ActivityItem } from "@/data/activityTypes";
import { useActivity } from "@/store/activity";
import { rememberBigStores } from "@/data/bigStores";
import { useCart } from "@/store/cart";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useFocusEffect: jest.fn(), useRouter: () => ({ push: mockPush, back: jest.fn() }) }));

// Imported after the mock so the screen picks it up.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Activity = require("../app/(tabs)/activity").default;

const laundry = (over: Partial<ActivityItem> = {}): ActivityItem => ({
  id: "o1", kind: "laundry", title: "Wash · Dry · Fold", subtitle: "", date: "", amount: 18, status: "completed", icon: "shirt", bags: 3, ...over,
});
const retail = (lines: ActivityItem["lines"]): ActivityItem => ({
  id: "r1", kind: "retail", title: "Target", subtitle: "", date: "", amount: 20, status: "completed", icon: "basket", lines,
});

describe("Reorder helpers", () => {
  it("presets the past bag count, never below one", () => {
    expect(reorderBags(laundry())).toBe(3);
    expect(reorderBags(laundry({ bags: undefined }))).toBe(1);
    expect(reorderBags(laundry({ bags: 0 }))).toBe(1);
  });

  it("reopens only approved stores that have their own site", () => {
    rememberBigStores(["target"]);
    const past = retail([
      { productId: "tg1", retailerId: "target", qty: 2 },
      { productId: "tg2", retailerId: "target", qty: 1 },
      { productId: "co1", retailerId: "costco", qty: 3 }, // Costco is coming soon
    ]);
    expect(reorderStores(past)).toEqual(["target"]);
    expect(canReorder(retail([{ productId: "co1", retailerId: "costco", qty: 1 }]))).toBe(false);
    rememberBigStores([]);
    expect(reorderStores(past)).toEqual([]);
  });
});

describe("Activity: Reorder and Rate on past orders", () => {
  beforeEach(() => {
    mockPush.mockClear();
    useCart.setState({ items: {} });
    useActivity.setState({
      status: "ready",
      live: true,
      items: [
        laundry({ id: "l-unrated", bags: 4 }),
        laundry({ id: "l-rated", bags: 2, rated: true }),
        retail([{ productId: "tg1", retailerId: "target", qty: 2 }, { productId: "tg2", retailerId: "target", qty: 1 }]),
      ],
    });
  });

  it("laundry Reorder opens the schedule flow with the same bag count", async () => {
    const view = await render(<Activity />);
    await fireEvent.press(view.getByText("Done"));
    await fireEvent.press(view.getAllByText("Reorder")[0]!);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/schedule", params: { bags: "4" } });
  });

  it("retail Reorder opens the store site and does not fill the cart", async () => {
    rememberBigStores(["target"]);
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const view = await render(<Activity />);
    await fireEvent.press(view.getByText("Done"));
    await fireEvent.press(view.getAllByText("Reorder")[2]!);
    expect(open).toHaveBeenCalledWith("https://www.target.com");
    expect(useCart.getState().items).toEqual({});
    expect(mockPush).not.toHaveBeenCalledWith("/cart");
    open.mockRestore();
  });

  it("offers Rate only until the order is rated", async () => {
    const view = await render(<Activity />);
    await fireEvent.press(view.getByText("Done"));
    expect(view.getAllByText("Rate")).toHaveLength(1);
    // "Rated" was a button that did nothing.
    expect(view.queryByText("Rated")).toBeNull();
    await fireEvent.press(view.getByText("Rate"));
    expect(mockPush).toHaveBeenCalledWith("/rate/l-unrated");
    await act(async () => useActivity.getState().markRated("l-unrated"));
    expect(useActivity.getState().items.find((a) => a.id === "l-unrated")?.rated).toBe(true);
  });
});
