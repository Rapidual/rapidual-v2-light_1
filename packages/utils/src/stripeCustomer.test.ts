import { describe, expect, it } from "vitest";
import { resolveStripeCustomer, stripeCustomerIdempotencyKey } from "./stripeCustomer";

describe("resolveStripeCustomer", () => {
  it("uses one idempotency key per user and does not create when an id is already stored", async () => {
    const keys: string[] = [];
    const id = await resolveStripeCustomer("user-1", {
      read: async () => "cus_stored",
      create: async (key) => {
        keys.push(key);
        return "cus_new";
      },
      claimIfNull: async () => {
        throw new Error("should not claim");
      },
    });
    expect(id).toBe("cus_stored");
    expect(keys).toEqual([]);
    expect(stripeCustomerIdempotencyKey("user-1")).toBe("stripe-customer:user-1");
    expect(stripeCustomerIdempotencyKey("user-2")).not.toBe(stripeCustomerIdempotencyKey("user-1"));
  });

  it("keeps the first customer when two callers race", async () => {
    let stored: string | null = null;
    let claims = 0;
    let reads = 0;
    let release: () => void = () => {};
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const keys: string[] = [];
    const created = ["cus_a", "cus_b"];

    const io = {
      read: async () => {
        reads += 1;
        if (reads <= 2) {
          if (reads === 2) release();
          else await bothRead;
          return null;
        }
        return stored;
      },
      create: async (key: string) => {
        keys.push(key);
        return created[keys.length - 1] ?? "cus_extra";
      },
      claimIfNull: async (customerId: string) => {
        if (stored === null) {
          stored = customerId;
          claims += 1;
        }
      },
    };

    const [first, second] = await Promise.all([
      resolveStripeCustomer("user-1", io),
      resolveStripeCustomer("user-1", io),
    ]);

    expect(keys).toEqual([
      "stripe-customer:user-1",
      "stripe-customer:user-1",
    ]);
    expect(claims).toBe(1);
    expect(stored).toBe("cus_a");
    expect(first).toBe("cus_a");
    expect(second).toBe("cus_a");
  });
});
