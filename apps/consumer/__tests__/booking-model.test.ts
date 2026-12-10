import { nextBagLine, priceView, returnLabel } from "../src/components/booking/model";

describe("booking price and return date", () => {
  it("prices 3 bags at $6 from the server ladder and shows the 4th-bag step", () => {
    const price = priceView(3);
    expect(price.tierCents).toBe(600);
    expect(price.amountCents).toBe(1800);
    expect(price.tiers.find((t) => t.current)?.label).toBe("3");
    expect(nextBagLine(3)).toContain("$5.50");
    expect(nextBagLine(3)).toContain("$22.00");
  });

  it("formats the return as the day after pickup", () => {
    expect(returnLabel("2026-12-11")).toBe("Back Sat, Dec 12");
  });
});
