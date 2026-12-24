import { render } from "@testing-library/react-native";
import { ImpactCard, type HomeImpactState } from "../src/components/home/ImpactCard";
import type { ImpactSnapshot } from "../src/data/repo";

const base: ImpactSnapshot = {
  bagsWashed: 0,
  ordersCounted: 0,
  storeStopsShared: 0,
  dualDays: 0,
  milesSaved: null,
  co2Kg: null,
  dualDaysPendingDistance: 0,
  depotConfigured: false,
  asOf: null,
  factor: null,
};

async function card(state: HomeImpactState, fontScale?: number) {
  return render(<ImpactCard state={state} onRetry={jest.fn()} onDetails={jest.fn()} fontScale={fontScale} />);
}

describe("home impact card", () => {
  it("shows shimmer tiles and no numbers while loading", async () => {
    const view = await card({ status: "loading" });
    expect(view.getByTestId("home-impact-card")).toBeOnTheScreen();
    expect(view.getByLabelText("Loading your impact")).toBeOnTheScreen();
    expect(view.queryByText("0")).toBeNull();
    expect(view.queryByText("Bags washed")).toBeNull();
    expect(view.queryByText("Miles saved")).toBeNull();
    expect(view.queryByText("CO₂ avoided")).toBeNull();
  });

  it("shows the light error card and leaves Book pickup alone", async () => {
    const view = await card({ status: "error" });
    expect(view.getByText("Couldn't load your impact")).toBeOnTheScreen();
    expect(view.getByText("Your bags and orders aren't affected.")).toBeOnTheScreen();
    expect(view.getByTestId("home-impact-retry")).toBeOnTheScreen();
    expect(view.queryByText("0")).toBeNull();
    expect(view.queryByText("Miles saved")).toBeNull();
  });

  it("shows measured zeros only after a successful read", async () => {
    const view = await card({ status: "ok", data: base });
    expect(view.getByText("Your first pickup starts your impact")).toBeOnTheScreen();
    expect(view.getAllByText("0").length).toBe(2);
    expect(view.getByText("after your first count")).toBeOnTheScreen();
    expect(view.getByText("after your first route day")).toBeOnTheScreen();
    expect(view.queryByText("Miles saved")).toBeNull();
    expect(view.queryByText("CO₂ avoided")).toBeNull();
    expect(view.queryByText(/coming once the depot is set/i)).toBeNull();
    expect(view.getByLabelText("Your impact. Your first pickup starts your impact. 0 bags washed. 0 store stops on your routes.")).toBeOnTheScreen();
  });

  it("shows counted bags and store pickups without miles when those values are null", async () => {
    const view = await card({
      status: "ok",
      data: { ...base, bagsWashed: 12, ordersCounted: 4, storeStopsShared: 7, depotConfigured: true },
    });
    expect(view.getByText("12")).toBeOnTheScreen();
    expect(view.getByText("7")).toBeOnTheScreen();
    expect(view.getByText("Bags washed")).toBeOnTheScreen();
    expect(view.getByText("counted at WashHQ")).toBeOnTheScreen();
    expect(view.getByText("Store stops on your routes")).toBeOnTheScreen();
    expect(view.getByText("store pickups on your laundry days")).toBeOnTheScreen();
    expect(view.queryByText("Miles saved")).toBeNull();
    expect(view.queryByText("CO₂ avoided")).toBeNull();
    expect(view.getByTestId("home-impact-details")).toBeOnTheScreen();
    expect(view.getByLabelText("Your impact. 12 bags washed. 7 store stops on your routes.")).toBeOnTheScreen();
  });

  it("shows miles and CO2 tiles only when the RPC returned measured numbers", async () => {
    const view = await card({
      status: "ok",
      data: {
        ...base,
        bagsWashed: 12,
        ordersCounted: 4,
        storeStopsShared: 7,
        dualDays: 2,
        depotConfigured: true,
        milesSaved: 3.2,
        co2Kg: 1.28,
      },
    });
    expect(view.getByText("Miles saved")).toBeOnTheScreen();
    expect(view.getByText("3.2")).toBeOnTheScreen();
    expect(view.getByText("CO₂ avoided")).toBeOnTheScreen();
    expect(view.getByText("1.28")).toBeOnTheScreen();
    expect(view.getByLabelText(/3.2 miles saved/)).toBeOnTheScreen();
    expect(view.getByLabelText(/1.28 kilograms of CO2 avoided/)).toBeOnTheScreen();
    expect(view.queryByText(/coming/i)).toBeNull();
  });

  it.each([
    ["WashHQ's address isn't the real one", { depotConfigured: false, dualDays: 2, milesSaved: 3.2, co2Kg: 1.28 }],
    ["no route carried both", { depotConfigured: true, dualDays: 0, milesSaved: 0, co2Kg: 0 }],
    ["the combined route was no shorter", { depotConfigured: true, dualDays: 2, milesSaved: 0, co2Kg: 0 }],
  ])("shows no miles or CO₂ when %s", async (_why, over) => {
    const view = await card({ status: "ok", data: { ...base, bagsWashed: 12, ordersCounted: 4, ...over } });
    expect(view.queryByText("Miles saved")).toBeNull();
    expect(view.queryByText("CO₂ avoided")).toBeNull();
  });

  it("hides a null metric and lets the odd last tile span the row", async () => {
    const view = await card(
      {
        status: "ok",
        data: { ...base, bagsWashed: 12, ordersCounted: 4, storeStopsShared: 7, dualDays: 2, depotConfigured: true, milesSaved: 3.2, co2Kg: null },
      },
      1,
    );
    expect(view.queryByText("CO₂ avoided")).toBeNull();
    expect(view.getByTestId("home-impact-tile-bags").props.style.width).toBe("48%");
    expect(view.getByTestId("home-impact-tile-stops").props.style.width).toBe("48%");
    expect(view.getByTestId("home-impact-tile-miles").props.style.width).toBe("100%");
  });

  it("stacks every tile when the font scale is 1.6 or larger", async () => {
    const view = await card(
      {
        status: "ok",
        data: { ...base, bagsWashed: 12, ordersCounted: 4, storeStopsShared: 7, dualDays: 2, milesSaved: 3.2, co2Kg: 1.28, depotConfigured: true },
      },
      1.6,
    );
    for (const id of ["bags", "stops", "miles", "co2"]) {
      expect(view.getByTestId(`home-impact-tile-${id}`).props.style.width).toBe("100%");
    }
  });
});
