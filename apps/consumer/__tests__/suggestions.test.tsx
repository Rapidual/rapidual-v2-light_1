import { render, fireEvent } from "@testing-library/react-native";
import { buildSuggestions } from "@/lib/suggestions";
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
    const s = buildSuggestions({ history, items: [laundry(3)], recurringActive: true, offers: [] });
    expect(s.find((x) => x.id === "bags")).toMatchObject({ title: "Try 3 bags", detail: "Save $1.00 per bag", action: { kind: "bags", bags: 3 } });
    expect(s.find((x) => x.id === "day")).toMatchObject({ title: "Book Tuesday" });
  });

  it("picks the most used store and skips weekly pickup when already set", () => {
    const s = buildSuggestions({
      history, recurringActive: true, offers: [], stores: ["target", "costco"],
      items: [laundry(2), retail("a", "target"), retail("b", "target"), retail("c", "costco")],
    });
    expect(s.find((x) => x.id === "store")).toMatchObject({ title: "Shop Target", action: { kind: "store", retailerId: "target" } });
    expect(s.find((x) => x.id === "recurring")).toBeUndefined();
  });

  it("names a store only once it's approved", () => {
    const items = [retail("a", "target"), retail("b", "target")];
    expect(buildSuggestions({ history: [], items, recurringActive: true, offers: [] })).toEqual([]);
  });

  it("doesn't call one order a habit", () => {
    const s = buildSuggestions({ history: history.slice(0, 2), items: [laundry(3), retail("a", "target")], recurringActive: false, offers: [] });
    expect(s).toEqual([]);
    // Three pickups on three different days: a usual count, but no usual day.
    const spread = buildSuggestions({ history: [{ weekday: 1, bags: 2 }, { weekday: 3, bags: 2 }, { weekday: 5, bags: 4 }], items: [], recurringActive: false, offers: [] });
    expect(spread.map((x) => x.id)).toEqual(["bags"]);
  });

  it("offers weekly pickup when not set up", () => {
    const s = buildSuggestions({ history, items: [laundry(3)], recurringActive: false, offers: [] });
    expect(s.find((x) => x.id === "recurring")).toMatchObject({ reason: "You order most on Tuesdays" });
  });

  it("shows only the offers the server sent", () => {
    expect(buildSuggestions({ history: [], items: [], recurringActive: false, offers: [] })).toEqual([]);
    const offers = [{ code: "SPRING", title: "Spring offer", reason: "10% off your bags" }];
    expect(buildSuggestions({ history: [], items: [], recurringActive: false, offers })).toEqual([
      expect.objectContaining({ id: "offer-SPRING", reason: "10% off your bags with SPRING", action: { kind: "promo", code: "SPRING" } }),
    ]);
  });

  it("says why each is here, never a score, and a tap runs the action", async () => {
    const onAction = jest.fn();
    const items = [laundry(3), retail("a", "target"), retail("b", "target")];
    const view = await render(
      <PersonalSuggestions suggestions={buildSuggestions({ history, items, recurringActive: false, offers: [], stores: ["target"] })} onAction={onAction} />,
    );
    expect(view.getByText("For you")).toBeOnTheScreen();
    expect(view.queryByText(/match|%|avg/i)).toBeNull();
    await fireEvent.press(view.getByText("Open Target"));
    expect(onAction).toHaveBeenCalledWith({ kind: "store", retailerId: "target" });
  });
});
