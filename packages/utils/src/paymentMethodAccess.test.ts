import { describe, expect, it } from "vitest";
import { cardBelongsToCustomer, useOwnedCard } from "./paymentMethodAccess";

describe("cardBelongsToCustomer", () => {
  it("matches only the caller's Stripe customer", () => {
    expect(cardBelongsToCustomer("cus_a", "cus_a")).toBe(true);
    expect(cardBelongsToCustomer("cus_b", "cus_a")).toBe(false);
    expect(cardBelongsToCustomer(null, "cus_a")).toBe(false);
    expect(cardBelongsToCustomer("", "cus_a")).toBe(false);
  });
});

describe("useOwnedCard", () => {
  it("does not detach another customer's card and records the attempt", async () => {
    const detached: string[] = [];
    const errors: Record<string, string>[] = [];
    const result = await useOwnedCard({
      callerCustomerId: "cus_a",
      paymentMethodId: "pm_b",
      userId: "user_a",
      action: "detach",
      retrieve: async () => ({ customer: "cus_b" }),
      act: async () => {
        detached.push("pm_b");
      },
      recordError: async (_message, context) => {
        errors.push(context);
      },
    });
    expect(result).toEqual({ ok: false, status: 404, message: "Card not found" });
    expect(detached).toEqual([]);
    expect(errors).toEqual([{
      action: "detach",
      user_id: "user_a",
      payment_method_id: "pm_b",
      foreign_customer_id: "cus_b",
    }]);
  });

  it("detaches a card that belongs to the caller and does not log an error", async () => {
    const detached: string[] = [];
    const errors: string[] = [];
    const result = await useOwnedCard({
      callerCustomerId: "cus_a",
      paymentMethodId: "pm_a",
      userId: "user_a",
      action: "detach",
      retrieve: async () => ({ customer: "cus_a" }),
      act: async () => {
        detached.push("pm_a");
      },
      recordError: async (message) => {
        errors.push(message);
      },
    });
    expect(result).toEqual({ ok: true });
    expect(detached).toEqual(["pm_a"]);
    expect(errors).toEqual([]);
  });

  it("refuses set_default for a card that is not the caller's", async () => {
    let updated = false;
    const result = await useOwnedCard({
      callerCustomerId: "cus_a",
      paymentMethodId: "pm_b",
      userId: "user_a",
      action: "set_default",
      retrieve: async () => ({ customer: "cus_b" }),
      act: async () => {
        updated = true;
      },
      recordError: async () => {},
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(404);
    expect(updated).toBe(false);
  });
});
