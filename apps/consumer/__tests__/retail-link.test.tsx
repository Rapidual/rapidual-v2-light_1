import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render, fireEvent } from "@testing-library/react-native";
import { RetailLinkCard } from "@/components/retail/RetailLinkCard";
import { HOME_LINK_ORDER } from "@/data/retailerMarks";
import { RETAIL_PARTNERS } from "@/data/retailers";
import { retailerSite } from "@/lib/retailerSites";

// Jest's phone has double-size text. The tiles are for ordinary sizes; large-text.test.tsx has the list.
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => ({ width: 393, height: 852, scale: 3, fontScale: 1 }) }));

describe("Stores on Home", () => {
  it("keeps the original's companies and order, each named in text", async () => {
    expect([...HOME_LINK_ORDER]).toEqual(["walmart", "target", "ulta", "costco", "homedepot", "bestbuy", "kohls", "bedbathbeyond"]);
    const view = await render(<RetailLinkCard onSeeAll={() => {}} onOpenStore={() => {}} onOpenMarketplace={() => {}} />);
    for (const id of HOME_LINK_ORDER) {
      expect(RETAIL_PARTNERS.some((p) => p.id === id)).toBe(true);
      expect(view.getByTestId(`wordmark-${id}`, { includeHiddenElements: true })).toBeOnTheScreen();
    }
    expect(view.getByTestId("wordmark-walmart")).toHaveTextContent("Walmart");
  });

  it("ships no retailer logo until permission is in writing", () => {
    const assets = readdirSync(join(__dirname, "../assets"), { recursive: true }).map(String);
    const names = /walmart|target|ulta|costco|depot|lowes|bestbuy|kohl|bedbath/i;
    expect(assets.filter((file) => names.test(file))).toEqual([]);
    const marks = readFileSync(join(__dirname, "../src/data/retailerMarks.ts"), "utf8");
    expect(marks).toMatch(/LOGO PERMISSION: none/);
    expect(marks).not.toMatch(/require\(/);
  });

  it("says one true thing: each store opens on its own site", async () => {
    const view = await render(<RetailLinkCard onSeeAll={() => {}} onOpenStore={() => {}} onOpenMarketplace={() => {}} />);
    expect(view.getByText("Shop your stores")).toBeOnTheScreen();
    expect(view.getByText("Each store opens on its own site, with its own delivery.")).toBeOnTheScreen();
    // Linking isn't open, and Rapidual doesn't deliver for these stores.
    expect(view.queryByText(/link your|free delivery/i)).toBeNull();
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
