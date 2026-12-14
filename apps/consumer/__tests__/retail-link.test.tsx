import { render, fireEvent } from "@testing-library/react-native";
import { RetailLinkCard } from "@/components/retail/RetailLinkCard";
import { RETAILER_LOGOS, HOME_LINK_ORDER } from "@/mock/retailer-logos";
import { RETAIL_PARTNERS } from "@/mock/retail-partners";
import { useRetail } from "@/store/retail";

describe("Link Your Retail Accounts card (original web app)", () => {
  beforeEach(() => {
    useRetail.setState({ linked: Object.fromEntries(RETAIL_PARTNERS.map((p) => [p.id, p.linked])) });
  });

  it("uses the original's companies, each with an official logo", () => {
    expect([...HOME_LINK_ORDER]).toEqual(["walmart", "target", "ulta", "costco", "homedepot", "bestbuy", "kohls", "bedbathbeyond"]);
    for (const id of HOME_LINK_ORDER) {
      expect(RETAIL_PARTNERS.some((p) => p.id === id)).toBe(true);
      if (id !== "ulta") expect(RETAILER_LOGOS[id]).toBeTruthy();
    }
    expect(RETAILER_LOGOS.ulta).toBeUndefined();
  });

  it("shows the original's heading and lines", async () => {
    const view = await render(<RetailLinkCard onSeeAll={() => {}} onOpenStore={() => {}} onOpenMarketplace={() => {}} />);
    expect(view.getByText("Link Your Retail Accounts")).toBeOnTheScreen();
    expect(view.getByText("For Rapid Free Delivery")).toBeOnTheScreen();
    expect(view.getByText("Available in your area now!")).toBeOnTheScreen();
    expect(view.getByText("1 account linked. Tap a store to shop it.")).toBeOnTheScreen(); // Target starts linked
  });

  it("each available store's tile opens that store's marketplace page", async () => {
    const onOpenStore = jest.fn();
    const onOpenMarketplace = jest.fn();
    const view = await render(<RetailLinkCard onSeeAll={() => {}} onOpenStore={onOpenStore} onOpenMarketplace={onOpenMarketplace} />);
    await fireEvent.press(view.getByLabelText("Target, linked"));
    await fireEvent.press(view.getByLabelText("The Home Depot, not linked"));
    await fireEvent.press(view.getByLabelText("Kohl's, not linked"));
    await fireEvent.press(view.getByLabelText("Walmart, not linked"));
    await fireEvent.press(view.getByLabelText("Ulta Beauty, not linked"));
    expect(onOpenStore.mock.calls.map((c) => c[0])).toEqual(["target", "homedepot", "kohls", "walmart", "ulta"]);
    expect(onOpenMarketplace).not.toHaveBeenCalled();
    // Opening a store doesn't change what's linked.
    expect(view.getByText("1 account linked. Tap a store to shop it.")).toBeOnTheScreen();
  });

  it("every tile it opens has a marketplace store with products", () => {
    const { productsFor } = require("@/mock/catalog");
    for (const id of HOME_LINK_ORDER) {
      const p = RETAIL_PARTNERS.find((r) => r.id === id)!;
      if (p.available) expect(productsFor(id).length).toBeGreaterThan(0);
    }
  });

  it("coming-soon stores open the marketplace tab and can't be linked", async () => {
    const onOpenStore = jest.fn();
    const onOpenMarketplace = jest.fn();
    const view = await render(<RetailLinkCard onSeeAll={() => {}} onOpenStore={onOpenStore} onOpenMarketplace={onOpenMarketplace} />);
    for (const label of ["Costco", "Best Buy", "Bed Bath & Beyond"]) {
      await fireEvent.press(view.getByLabelText(`${label}, coming soon`));
    }
    expect(onOpenMarketplace).toHaveBeenCalledTimes(3);
    expect(onOpenStore).not.toHaveBeenCalled();
    expect(useRetail.getState().linked.walmart).toBe(false);
  });

  it("See all opens the full link-accounts screen", async () => {
    const onSeeAll = jest.fn();
    const view = await render(<RetailLinkCard onSeeAll={onSeeAll} onOpenStore={() => {}} onOpenMarketplace={() => {}} />);
    await fireEvent.press(view.getByText("See all"));
    expect(onSeeAll).toHaveBeenCalled();
  });
});
