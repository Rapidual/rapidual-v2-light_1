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
    expect([...HOME_LINK_ORDER]).toEqual(["walmart", "target", "costco", "homedepot", "bestbuy", "kohls", "bedbathbeyond"]);
    for (const id of HOME_LINK_ORDER) {
      expect(RETAILER_LOGOS[id]).toBeTruthy();
      expect(RETAIL_PARTNERS.some((p) => p.id === id)).toBe(true);
    }
  });

  it("shows the original's heading and lines", async () => {
    const view = await render(<RetailLinkCard onSeeAll={() => {}} />);
    expect(view.getByText("Link Your Retail Accounts")).toBeOnTheScreen();
    expect(view.getByText("For Rapid Free Delivery")).toBeOnTheScreen();
    expect(view.getByText("Available in your area now!")).toBeOnTheScreen();
    expect(view.getByText("1 account linked.")).toBeOnTheScreen(); // Target starts linked
  });

  it("tapping an available store links and unlinks it", async () => {
    const view = await render(<RetailLinkCard onSeeAll={() => {}} />);
    await fireEvent.press(view.getByLabelText("Kohl's, not linked"));
    expect(view.getByLabelText("Kohl's, linked")).toBeOnTheScreen();
    expect(view.getByText("2 accounts linked.")).toBeOnTheScreen();
    await fireEvent.press(view.getByLabelText("Kohl's, linked"));
    expect(view.getByText("1 account linked.")).toBeOnTheScreen();
  });

  it("coming-soon stores can't be linked yet", async () => {
    const view = await render(<RetailLinkCard onSeeAll={() => {}} />);
    await fireEvent.press(view.getByLabelText("Walmart, coming soon"));
    expect(useRetail.getState().linked.walmart).toBe(false);
  });

  it("See all opens the full link-accounts screen", async () => {
    const onSeeAll = jest.fn();
    const view = await render(<RetailLinkCard onSeeAll={onSeeAll} />);
    await fireEvent.press(view.getByText("See all"));
    expect(onSeeAll).toHaveBeenCalled();
  });
});
