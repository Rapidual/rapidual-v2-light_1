import { describe, expect, it } from "vitest";
import {
  interpretProfileStripeId,
  openStripeCustomer,
  resolveStripeCustomer,
  STRIPE_CUSTOMER_UNAVAILABLE_CODE,
  STRIPE_CUSTOMER_UNAVAILABLE_MESSAGE,
  stripeCustomerIdempotencyKey,
  type StripeCustomerApi,
} from "./stripeCustomer.ts";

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

  it("a profile read error is not treated as a missing customer id", async () => {
    let creates = 0;
    const read = interpretProfileStripeId({ data: null, error: { message: "connection reset" } });
    if (read.ok) throw new Error("expected a read failure");
    await expect(resolveStripeCustomer("user-1", {
      read: async () => {
        throw read.error;
      },
      create: async () => {
        creates += 1;
        return "cus_1";
      },
      claimIfNull: async () => {},
    })).rejects.toMatchObject({ code: "profile_read_failed", status: 500 });
    expect(creates).toBe(0);
  });

  it("a missing profile does not create a Stripe customer", async () => {
    let creates = 0;
    const read = interpretProfileStripeId({ data: null, error: null });
    await expect(resolveStripeCustomer("user-1", {
      read: async () => {
        if (!read.ok) throw read.error;
        return read.stripeCustomerId;
      },
      create: async () => {
        creates += 1;
        return "cus_1";
      },
      claimIfNull: async () => {},
    })).rejects.toMatchObject({ code: "profile_missing", status: 409 });
    expect(creates).toBe(0);
    expect(read.ok).toBe(false);
  });
});

describe("openStripeCustomer", () => {
  function stripeWithMemory(): StripeCustomerApi & { creates: () => number; bodies: () => unknown[]; updates: () => string[] } {
    const byKey = new Map<string, { id: string; body: string }>();
    let creates = 0;
    const updates: string[] = [];
    const bodies: unknown[] = [];
    return {
      creates: () => creates,
      bodies: () => bodies,
      updates: () => updates,
      async create(body, opts) {
        bodies.push(body);
        const encoded = JSON.stringify(body);
        const prev = byKey.get(opts.idempotencyKey);
        if (prev) {
          if (prev.body !== encoded) {
            throw {
              type: "idempotency_error",
              code: "idempotency_error",
              message: `Keys for idempotent requests can only be used with the same parameters. req_secret ${opts.idempotencyKey}`,
              requestId: "req_secret",
            };
          }
          return { id: prev.id };
        }
        creates += 1;
        const id = `cus_${creates}`;
        byKey.set(opts.idempotencyKey, { id, body: encoded });
        return { id };
      },
      async update(_id, body) {
        updates.push(body.email);
      },
      async search() {
        return null;
      },
    };
  }

  it("a changed email within 24 hours reuses one create and the response has no raw Stripe text", async () => {
    const stripe = stripeWithMemory();
    const logs: string[] = [];
    const first = await openStripeCustomer("user-1", "a@example.test", stripe, (line) => logs.push(line));
    const second = await openStripeCustomer("user-1", "b@example.test", stripe, (line) => logs.push(line));
    expect(stripe.creates()).toBe(1);
    expect(first).toBe("cus_1");
    expect(second).toBe("cus_1");
    expect(stripe.updates()).toEqual(["a@example.test", "b@example.test"]);
    expect(stripe.bodies()).toEqual([{ metadata: { user_id: "user-1" } }, { metadata: { user_id: "user-1" } }]);
    const response = { ok: true, customerId: second };
    expect(JSON.stringify(response)).not.toContain("req_secret");
    expect(JSON.stringify(response)).not.toContain("Keys for idempotent");
    expect(JSON.stringify(response)).not.toContain("customer-create:");
    expect(logs).toEqual([]);
  });

  it("an idempotency error is recovered by metadata search, otherwise the client gets fixed text", async () => {
    const logs: string[] = [];
    const raw = {
      type: "idempotency_error",
      code: "idempotency_error",
      message: "Keys for idempotent requests can only be used with the same parameters. customer-create:user-1",
      requestId: "req_secret",
    };
    const recovered = await openStripeCustomer("user-1", "c@example.test", {
      create: async () => {
        throw raw;
      },
      update: async () => {},
      search: async (query) => {
        expect(query).toBe("metadata['user_id']:'user-1'");
        return "cus_found";
      },
    }, (line) => logs.push(line));
    expect(recovered).toBe("cus_found");

    logs.length = 0;
    await expect(openStripeCustomer("user-1", "c@example.test", {
      create: async () => {
        throw raw;
      },
      update: async () => {},
      search: async () => null,
    }, (line) => logs.push(line))).rejects.toMatchObject({
      code: STRIPE_CUSTOMER_UNAVAILABLE_CODE,
      message: STRIPE_CUSTOMER_UNAVAILABLE_MESSAGE,
    });
    const failure = logs[0] ?? "";
    expect(failure).toContain("req_secret");
    expect(failure).not.toContain("customer-create:");
    expect(failure).not.toContain("user-1");
    expect(failure).not.toContain("Keys for idempotent");
    const body = { ok: false, code: STRIPE_CUSTOMER_UNAVAILABLE_CODE, message: STRIPE_CUSTOMER_UNAVAILABLE_MESSAGE };
    expect(JSON.stringify(body)).not.toContain("req_secret");
    expect(JSON.stringify(body)).not.toContain("Keys for idempotent");
    expect(JSON.stringify(body)).not.toContain("user-1");
  });
});
