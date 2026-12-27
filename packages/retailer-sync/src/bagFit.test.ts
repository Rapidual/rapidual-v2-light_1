import { describe, expect, it } from "vitest";
import { bagFitOf, gramsFromShopify, toMillimeters } from "./bagFit.ts";
import { textStoreName } from "./schema.ts";

describe("bag fit and store names", () => {
  it("classes parcels for driver capacity", () => {
    expect(bagFitOf({ weightGrams: 200, lengthMm: 200, widthMm: 100, heightMm: 40 })).toBe("envelope");
    expect(bagFitOf({ weightGrams: 800, lengthMm: null, widthMm: null, heightMm: null })).toBe("small");
    expect(bagFitOf({ weightGrams: 3000, lengthMm: null, widthMm: null, heightMm: null })).toBe("medium");
    expect(bagFitOf({ weightGrams: 9000, lengthMm: null, widthMm: null, heightMm: null })).toBe("large");
    expect(bagFitOf({ weightGrams: 20000, lengthMm: null, widthMm: null, heightMm: null })).toBe("oversized");
    expect(bagFitOf({ weightGrams: null, lengthMm: null, widthMm: null, heightMm: null })).toBe("medium");
  });

  it("converts Shopify and CSV units", () => {
    expect(gramsFromShopify(320, null, null)).toBe(320);
    expect(gramsFromShopify(null, 1, "lb")).toBe(454);
    expect(toMillimeters(10, "in")).toBe(254);
  });

  it("keeps store names as text and refuses a logo URL", () => {
    expect(textStoreName("Open House Gifts")).toBe("Open House Gifts");
    expect(textStoreName("<img src='logo.png'>Open House Gifts")).toBe("Open House Gifts");
    expect(textStoreName("https://cdn.example/logo.png")).toBeNull();
  });
});
