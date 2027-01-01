import { useState } from "react";
import { act, render, fireEvent } from "@testing-library/react-native";
import { QuickOrderCard, OrderNowBar } from "@/components/order/QuickOrderCard";

function Harness({ suggested, onOrder }: { suggested?: number; onOrder?: () => void }) {
  const [bags, setBags] = useState(1);
  return (
    <>
      <QuickOrderCard bags={bags} onBagsChange={setBags} suggestedBags={suggested} />
      <OrderNowBar bags={bags} onOrder={onOrder ?? (() => {})} />
    </>
  );
}

describe("Quick bag ordering (original web app flow)", () => {
  it("starts at one bag with the single-bag estimate", async () => {
    const view = await render(<Harness />);
    expect(view.getByText("How many bags?")).toBeOnTheScreen();
    expect(view.getByText("bag")).toBeOnTheScreen();
    // card estimate and sticky bar both show $7.00
    expect(view.getAllByText(/\$7\.00/).length).toBe(2);
  });

  it("plus and minus change the count and the estimate stays on the v2 ladder", async () => {
    const view = await render(<Harness />);
    await fireEvent.press(view.getByLabelText("Add a bag"));
    await fireEvent.press(view.getByLabelText("Add a bag"));
    expect(view.getByText("bags")).toBeOnTheScreen();
    expect(view.getAllByText(/\$18\.00/).length).toBe(2); // 3 × $6.00
    await fireEvent.press(view.getByLabelText("Remove a bag"));
    expect(view.getAllByText(/\$13\.00/).length).toBe(2); // 2 × $6.50
  });

  it("never goes below one bag", async () => {
    const view = await render(<Harness />);
    await fireEvent.press(view.getByLabelText("Remove a bag"));
    expect(view.getAllByText(/\$7\.00/).length).toBe(2);
  });

  it("offers the usual bag count from history and applies it", async () => {
    const view = await render(<Harness suggested={3} />);
    await fireEvent.press(view.getByText("Set 3 bags"));
    expect(view.getAllByText(/\$18\.00/).length).toBe(2);
    expect(view.queryByText("Set 3 bags")).toBeNull();
  });

  it("has one way to order, with the bags and the price on it", async () => {
    const onOrder = jest.fn();
    const view = await render(<Harness onOrder={onOrder} />);
    expect(view.getAllByText(/order now/i).length).toBe(1);
    expect(view.getByText("1 bag · $7.00")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("order-now"));
    expect(onOrder).toHaveBeenCalledTimes(1);
  });
});

describe("Sustainability card on Home (original web app)", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { SavingsCard } = require("@/components/SavingsPanel");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { savingsFor, pickupQuote } = require("@rapidual/utils");

  it("shows the four savings tiles computed from the bag count", async () => {
    const view = await render(<SavingsCard bagCount={2} orderTotal={pickupQuote(2).total} />);
    const s = savingsFor(2);
    expect(view.getByText("Environmental & Cost Savings")).toBeOnTheScreen();
    expect(view.getByText(String(s.gallons))).toBeOnTheScreen();
    expect(view.getByText(String(s.minutes))).toBeOnTheScreen();
    expect(view.getByText("Total Cost Savings")).toBeOnTheScreen();
    expect(view.getByText("Real Order Price")).toBeOnTheScreen();
  });

  it("shows CO₂ only from a route that was measured from the real WashHQ", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useImpact } = require("@/store/impact");
    const snap = { ordersCounted: 3, bagsWashed: 7, storeStopsShared: 1, dualDays: 1, milesSaved: 4, co2Kg: 1.6, depotConfigured: false };
    useImpact.setState({ snapshot: snap, status: "ready", fetchedAt: Date.now() });
    const view = await render(<SavingsCard bagCount={2} orderTotal={13} />);
    expect(view.getByLabelText("CO₂ from your routes, coming soon")).toBeOnTheScreen();
    await act(async () => useImpact.setState({ snapshot: { ...snap, depotConfigured: true } }));
    expect(view.getByLabelText("3.5 Pounds CO₂, your routes")).toBeOnTheScreen();
    await act(async () => useImpact.getState().reset());
  });

  it("says how far ahead they come out when the value is more than the order", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { orderValue, currency } = require("@rapidual/utils");
    const { realPrice } = orderValue(7, 1);
    expect(realPrice).toBeLessThan(0);
    const view = await render(<SavingsCard bagCount={1} orderTotal={7} />);
    expect(view.getByText("Real Order Price")).toBeOnTheScreen();
    expect(view.getByLabelText(`You come out ${currency(-realPrice)} ahead`)).toBeOnTheScreen();
    // A bare "-$3.55" read as a bug. The ⓘ still shows the sum.
    expect(view.queryByText(currency(realPrice))).toBeNull();
  });

  it("tapping a tile shows how that figure is calculated", async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SAVINGS_EXPLAINERS } = require("@rapidual/utils");
    const view = await render(<SavingsCard bagCount={1} orderTotal={7} />);
    await fireEvent.press(view.getByText("Gallons of water"));
    expect(view.getByText(SAVINGS_EXPLAINERS.water)).toBeOnTheScreen();
    expect(view.getByText("kWh of electricity")).toBeOnTheScreen();
  });
});
