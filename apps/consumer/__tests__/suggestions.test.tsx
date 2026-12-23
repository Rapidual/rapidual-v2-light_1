import { render, fireEvent } from "@testing-library/react-native";
import { buildSuggestions, suggestionStats } from "@/lib/suggestions";
import { PersonalSuggestions } from "@/components/PersonalSuggestions";
import type { ActivityItem } from "@/data/activityTypes";

const laundry = (bags: number): ActivityItem => ({
  id: `l${bags}`, kind: "laundry", title: "", subtitle: "", date: "", amount: 0, status: "completed", icon: "shirt", bags,
});
const retail = (id: string, retailerId: string): ActivityItem => ({
  id, kind: "retail", title: "", subtitle: "", date: "", amount: 0, status: "completed", icon: "basket",
  lines: [{ productId: "p", retailerId, qty: 1 }],
});
const history = [
  { weekday: 2, bags: 3 },
  { weekday: 2, bags: 3 },
  { weekday: 5, bags: 1 },
];

describe("Personal suggestions from real history", () => {
  it("suggests the usual bag count and day, with savings from the real ladder", () => {
    const s = buildSuggestions({ history, items: [laundry(3)], recurringActive: true });
    expect(s.find((x) => x.id === "bags")).toMatchObject({ title: "Try 3 bags", detail: "Save $1.00 per bag", match: 67, action: { kind: "bags", bags: 3 } });
    expect(s.find((x) => x.id === "day")).toMatchObject({ title: "Book Tuesday" });
  });

  it("picks the most used store and skips weekly pickup when already set", () => {
    const s = buildSuggestions({
      history, recurringActive: true,
      items: [laundry(2), retail("a", "target"), retail("b", "target"), retail("c", "costco")],
    });
    expect(s.find((x) => x.id === "store")).toMatchObject({ title: "Shop Target", match: 67, action: { kind: "store", retailerId: "target" } });
    expect(s.find((x) => x.id === "recurring")).toBeUndefined();
  });

  it("offers weekly pickup when not set up", () => {
    const s = buildSuggestions({ history, items: [laundry(3)], recurringActive: false });
    expect(s.find((x) => x.id === "recurring")).toMatchObject({ reason: "You order most on Tuesdays" });
  });

  it("offers a real welcome code only before the first laundry order", () => {
    expect(buildSuggestions({ history: [], items: [], recurringActive: false }).map((x) => x.id)).toEqual(["welcome"]);
    expect(buildSuggestions({ history, items: [laundry(1)], recurringActive: false }).find((x) => x.id === "welcome")).toBeUndefined();
    const welcome = buildSuggestions({ history: [], items: [], recurringActive: false })[0]!;
    expect(welcome.action).toEqual({ kind: "promo", code: "WELCOME15" });
  });

  it("counts orders, average bags and stores", () => {
    expect(suggestionStats([laundry(2), laundry(3), retail("a", "target"), retail("b", "cvs")])).toEqual({ orders: 4, avgBags: 2.5, retailers: 2 });
    expect(suggestionStats([])).toEqual({ orders: 0, avgBags: null, retailers: 0 });
  });

  it("renders the cards and stats, and a tap runs the action", async () => {
    const onAction = jest.fn();
    const items = [laundry(3), retail("a", "target")];
    const view = await render(
      <PersonalSuggestions suggestions={buildSuggestions({ history, items, recurringActive: false })} stats={suggestionStats(items)} onAction={onAction} />,
    );
    expect(view.getByText("Personalized for You")).toBeOnTheScreen();
    expect(view.getByText("Avg Bags")).toBeOnTheScreen();
    await fireEvent.press(view.getByText("Open Target"));
    expect(onAction).toHaveBeenCalledWith({ kind: "store", retailerId: "target" });
  });
});
