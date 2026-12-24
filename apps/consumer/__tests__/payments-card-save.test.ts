import { presentSavePaymentMethod, saveKnownCard } from "../src/lib/payments";

describe("card save without a mock success", () => {
  it("returns ok false when no order was saved", async () => {
    const result = await presentSavePaymentMethod();
    expect(result.ok).toBe(false);
  });

  it("returns ok false when the payments backend does not confirm a card", async () => {
    const saved = await presentSavePaymentMethod("order-1");
    const known = await saveKnownCard("order-1", "pm_123");
    expect(saved.ok).toBe(false);
    expect(known.ok).toBe(false);
  });
});
