import { act, render } from "@testing-library/react-native";
import Impact, { milesCard } from "../app/impact";
import Profile from "../app/(tabs)/profile";
import type { ImpactSnapshot } from "../src/data/repo";
import { useImpact } from "../src/store/impact";

const MEASURED_ZERO: ImpactSnapshot = {
  bagsWashed: 0,
  ordersCounted: 0,
  storeStopsShared: 0,
  dualDays: 0,
  milesSaved: 0,
  co2Kg: 0,
  dualDaysPendingDistance: 0,
  depotConfigured: true,
  asOf: "2026-06-03T18:00:00Z",
  factor: {
    value: 400,
    unit: "g CO2 / vehicle mile",
    source: "US EPA, EPA-420-F-23-014 (June 2023)",
    sourceUrl: "https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle",
  },
};

beforeEach(() => {
  useImpact.setState({ snapshot: null, status: "loading" });
});

describe("impact fetch state", () => {
  it("does not show a measured 0 while loading or after a failed fetch", async () => {
    const view = await render(<Impact />);
    expect(view.getByText("Loading your impact.")).toBeOnTheScreen();
    expect(view.queryByText("0")).toBeNull();
    expect(view.queryByText("Store stops on your routes")).toBeNull();

    await act(async () => {
      await useImpact.getState().hydrate();
    });

    expect(view.getByText("Couldn't load your impact.")).toBeOnTheScreen();
    expect(useImpact.getState().status).toBe("error");
    expect(useImpact.getState().snapshot).toBeNull();
    expect(view.queryByText("0")).toBeNull();
    expect(view.getByText(/store pickups on routes that also carried your laundry/)).toBeOnTheScreen();
    expect(view.queryByText(/store drop-off/i)).toBeNull();
  });

  it("shows a measured 0 only after a successful read", async () => {
    useImpact.setState({ snapshot: MEASURED_ZERO, status: "ready" });
    const view = await render(<Impact />);
    expect(view.getByText("Store stops on your routes")).toBeOnTheScreen();
    expect(view.getAllByText("0").length).toBeGreaterThan(0);
    expect(view.getByText(/store pickups on routes that also carried your laundry/)).toBeOnTheScreen();
    expect(view.queryByText(/store drop-off/i)).toBeNull();
  });

  it("keeps the last successful read when a later fetch fails", async () => {
    useImpact.setState({ snapshot: MEASURED_ZERO, status: "ready" });
    await act(async () => {
      await useImpact.getState().hydrate();
    });
    expect(useImpact.getState().status).toBe("ready");
    expect(useImpact.getState().snapshot?.storeStopsShared).toBe(0);
  });
});

describe("miles saved and CO2", () => {
  const snap = (over: Partial<ImpactSnapshot>): ImpactSnapshot => ({ ...MEASURED_ZERO, ...over });

  it("says coming soon until the WashHQ address is set, even when the server answers 0", async () => {
    useImpact.setState({ snapshot: snap({ depotConfigured: false, bagsWashed: 3, ordersCounted: 1 }), status: "ready" });
    const view = await render(<Impact />);
    expect(view.getByText("Miles saved: coming soon")).toBeOnTheScreen();
    expect(view.queryByText(/0 mi/)).toBeNull();
    expect(view.queryByText(/0 kg/)).toBeNull();
  });

  it("never shows a number that was not measured", () => {
    expect(milesCard(snap({})).measured).toBe(false);
    expect(milesCard(snap({ dualDays: 1, milesSaved: null, co2Kg: null, dualDaysPendingDistance: 1 }))).toMatchObject({ title: "Miles saved: measuring", measured: false });
  });

  it("shows the measured miles and CO2, and admits when there were none", () => {
    expect(milesCard(snap({ dualDays: 2, milesSaved: 12.4, co2Kg: 4.96 }))).toEqual({
      title: "12.4 miles saved", body: "4.96 kg of CO₂ not driven. Measured from your real routes.", measured: true,
    });
    expect(milesCard(snap({ dualDays: 2, milesSaved: -3, co2Kg: -1.2 })).title).toBe("No miles saved yet");
    expect(milesCard(snap({ dualDays: 1, milesSaved: 0.01, co2Kg: 0 })).body).toBe("Measured from your real routes.");
  });
});

describe("profile impact card", () => {
  it("does not describe a failed load as zero bags", async () => {
    const view = await render(<Profile />);
    expect(view.getByText("Loading your impact.")).toBeOnTheScreen();
    expect(view.queryByText("No counted bags yet")).toBeNull();

    await act(async () => {
      await useImpact.getState().hydrate();
    });
    expect(view.getByText("Couldn't load your impact.")).toBeOnTheScreen();
    expect(view.queryByText("No counted bags yet")).toBeNull();
  });

  it("shows zero bags after a successful read", async () => {
    useImpact.setState({ snapshot: MEASURED_ZERO, status: "ready" });
    const view = await render(<Profile />);
    expect(view.getByText("No counted bags yet")).toBeOnTheScreen();
  });
});
