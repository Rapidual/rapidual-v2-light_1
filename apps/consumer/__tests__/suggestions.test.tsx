import { render, fireEvent } from "@testing-library/react-native";
import { buildSuggestions } from "@/lib/suggestions";
import { PersonalSuggestions } from "@/components/PersonalSuggestions";

const history = [
  { weekday: 2, bags: 3 },
  { weekday: 2, bags: 3 },
  { weekday: 5, bags: 1 },
];

describe("Personal suggestions from real history", () => {
  it("suggests the usual bag count and day, with savings from the real ladder", () => {
    const s = buildSuggestions({ history, recurringActive: true, offers: [] });
    expect(s.find((x) => x.id === "bags")).toMatchObject({ title: "Try 3 bags", detail: "Save $1.00 per bag", action: { kind: "bags", bags: 3 } });
    expect(s.find((x) => x.id === "day")).toMatchObject({ title: "Book Tuesday" });
  });

  it("doesn't call one order a habit", () => {
    const s = buildSuggestions({ history: history.slice(0, 2), recurringActive: false, offers: [] });
    expect(s).toEqual([]);
    // Three pickups on three different days: a usual count, but no usual day.
    const spread = buildSuggestions({ history: [{ weekday: 1, bags: 2 }, { weekday: 3, bags: 2 }, { weekday: 5, bags: 4 }], recurringActive: false, offers: [] });
    expect(spread.map((x) => x.id)).toEqual(["bags"]);
  });

  it("offers weekly pickup when not set up", () => {
    const s = buildSuggestions({ history, recurringActive: false, offers: [] });
    expect(s.find((x) => x.id === "recurring")).toMatchObject({ reason: "You order most on Tuesdays" });
  });

  it("shows only the offers the server sent", () => {
    expect(buildSuggestions({ history: [], recurringActive: false, offers: [] })).toEqual([]);
    const offers = [{ code: "SPRING", title: "Spring offer", reason: "10% off your bags" }];
    expect(buildSuggestions({ history: [], recurringActive: false, offers })).toEqual([
      expect.objectContaining({ id: "offer-SPRING", reason: "10% off your bags with SPRING", action: { kind: "promo", code: "SPRING" } }),
    ]);
  });

  it("says why each is here, never a score, and a tap runs the action", async () => {
    const onAction = jest.fn();
    const view = await render(
      <PersonalSuggestions suggestions={buildSuggestions({ history, recurringActive: false, offers: [] })} onAction={onAction} />,
    );
    expect(view.getByText("For you")).toBeOnTheScreen();
    expect(view.queryByText(/match|%|avg/i)).toBeNull();
    await fireEvent.press(view.getByText("Set 3 bags"));
    expect(onAction).toHaveBeenCalledWith({ kind: "bags", bags: 3 });
  });
});
