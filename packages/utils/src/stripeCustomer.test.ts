import { describe, expect, it } from "vitest";
import { resolveStripeCustomer, stripeCustomerIdempotencyKey } from "./stripeCustomer";

/** Counts a Stripe create once per idempotency key. A missing key is a new customer every time. */
function stripeMock() {
  const byKey = new Map<string, string>();
  let creates = 0;
  return {
    creates: () => creates,
    async create(idempotencyKey: string) {
      const existing = byKey.get(idempotencyKey);
      if (existing) return existing;
      creates += 1;
      const id = `cus_${creates}`;
      byKey.set(idempotencyKey, id);
      return id;
    },
  };
}

describe("resolveStripeCustomer", () => {
  it("two parallel first calls create one Stripe customer and store one id", async () => {
    const stripe = stripeMock();
    let stored: string | null = null;
    let reads = 0;
    let release: () => void = () => {};
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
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
      create: (key: string) => stripe.create(key),
      claimIfNull: async (customerId: string) => {
        if (stored === null) stored = customerId;
      },
    };

    const [first, second] = await Promise.all([
      resolveStripeCustomer("user-1", io),
      resolveStripeCustomer("user-1", io),
    ]);

    expect(stripe.creates()).toBe(1);
    expect(stored).toBe("cus_1");
    expect(first).toBe("cus_1");
    expect(second).toBe("cus_1");
    expect(stripeCustomerIdempotencyKey("user-1")).toBe("customer-create:user-1");
  });

  it("a retry after a timeout reuses the same Stripe customer", async () => {
    const stripe = stripeMock();
    let stored: string | null = null;
    let attempts = 0;
    const io = {
      read: async () => stored,
      create: (key: string) => stripe.create(key),
      claimIfNull: async (customerId: string) => {
        attempts += 1;
        if (attempts === 1) throw new Error("timeout");
        if (stored === null) stored = customerId;
      },
    };

    await expect(resolveStripeCustomer("user-1", io)).rejects.toThrow("timeout");
    expect(stripe.creates()).toBe(1);
    expect(stored).toBeNull();

    const id = await resolveStripeCustomer("user-1", io);
    expect(stripe.creates()).toBe(1);
    expect(id).toBe("cus_1");
    expect(stored).toBe("cus_1");
  });
});
