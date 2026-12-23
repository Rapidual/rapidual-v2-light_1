import { render, fireEvent } from "@testing-library/react-native";
import { RetailLinkCard } from "@/components/retail/RetailLinkCard";
import { RETAILER_LOGOS, HOME_LINK_ORDER } from "@/data/retailerLogos";
import { RETAIL_PARTNERS } from "@/data/retailers";
import { retailerSite } from "@/lib/retailerSites";

describe("Link Your Retail Accounts card (original web app)", () => {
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
    expect(view.getByText("Tap a store to shop it.")).toBeOnTheScreen();
    // No account is linked anywhere, so nothing may say one is.
    expect(view.queryByText(/account.* linked/)).toBeNull();
    expect(view.queryByLabelText(/linked/)).toBeNull();
  });

  it("each available store's tile opens that store's marketplace page", async () => {
    const onOpenStore = jest.fn();
    const onOpenMarketplace = jest.fn();
    const view = await render(<RetailLinkCard onSeeAll={() => {}} onOpenStore={onOpenStore} onOpenMarketplace={onOpenMarketplace} />);
    await fireEvent.press(view.getByLabelText("Target"));
    await fireEvent.press(view.getByLabelText("The Home Depot"));
    await fireEvent.press(view.getByLabelText("Kohl's"));
    await fireEvent.press(view.getByLabelText("Walmart"));
    await fireEvent.press(view.getByLabelText("Ulta Beauty"));
    expect(onOpenStore.mock.calls.map((c) => c[0])).toEqual(["target", "homedepot", "kohls", "walmart", "ulta"]);
    expect(onOpenMarketplace).not.toHaveBeenCalled();
  });

  it("every tile it opens has a real store site", () => {
    for (const id of HOME_LINK_ORDER) {
      const p = RETAIL_PARTNERS.find((r) => r.id === id)!;
      if (p.available) expect(retailerSite(id)).toMatch(/^https:/);
    }
  });

  it("coming-soon stores open the marketplace tab", async () => {
    const onOpenStore = jest.fn();
    const onOpenMarketplace = jest.fn();
    const view = await render(<RetailLinkCard onSeeAll={() => {}} onOpenStore={onOpenStore} onOpenMarketplace={onOpenMarketplace} />);
    for (const label of ["Costco", "Best Buy", "Bed Bath & Beyond"]) {
      await fireEvent.press(view.getByLabelText(`${label}, coming soon`));
    }
    expect(onOpenMarketplace).toHaveBeenCalledTimes(3);
    expect(onOpenStore).not.toHaveBeenCalled();
  });

  it("See all opens the full link-accounts screen", async () => {
    const onSeeAll = jest.fn();
    const view = await render(<RetailLinkCard onSeeAll={onSeeAll} onOpenStore={() => {}} onOpenMarketplace={() => {}} />);
    await fireEvent.press(view.getByText("See all"));
    expect(onSeeAll).toHaveBeenCalled();
  });
});
