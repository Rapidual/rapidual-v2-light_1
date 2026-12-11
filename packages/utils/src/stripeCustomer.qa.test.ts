// QA tests for resolveStripeCustomer. SRC points at the helper under test.
import { describe, expect, it } from "vitest";

const { resolveStripeCustomer, stripeCustomerIdempotencyKey } = await import(process.env.SRC ?? "./stripeCustomer.ts");

function stripeMock() {
  const byKey = new Map<string, string>();
  let creates = 0;
  return {
    creates: () => creates,
    async create(key: string | undefined) {
      if (key !== undefined && byKey.has(key)) return byKey.get(key)!;
      creates += 1;
      const id = `cus_${creates}`;
      if (key !== undefined) byKey.set(key, id);
      return id;
    },
  };
}
function db(initial: string | null | "missing") {
  let row: string | null | "missing" = initial;
  const claims: string[] = [];
  return {
    claims,
    stored: () => row,
    read: async () => (row === "missing" ? null : row),
    claimIfNull: async (id: string) => { claims.push(id); if (row === null) row = id; },
  };
}

describe("QA resolveStripeCustomer", () => {
  it("Q1 key is per user and stable", () => {
    expect(stripeCustomerIdempotencyKey("u1")).toBe("customer-create:u1");
    expect(stripeCustomerIdempotencyKey("u1")).toBe(stripeCustomerIdempotencyKey("u1"));
    expect(stripeCustomerIdempotencyKey("u2")).not.toBe(stripeCustomerIdempotencyKey("u1"));
  });
  it("Q2 stored id is returned without create or claim", async () => {
    const s = stripeMock(); const d = db("cus_stored");
    expect(await resolveStripeCustomer("u1", { read: d.read, create: s.create, claimIfNull: d.claimIfNull })).toBe("cus_stored");
    expect(s.creates()).toBe(0); expect(d.claims).toEqual([]);
  });
  it("Q3 re-read returns null (claim did not land): throws, does not return the created id", async () => {
    const s = stripeMock();
    await expect(resolveStripeCustomer("u1", { read: async () => null, create: s.create, claimIfNull: async () => {} })).rejects.toThrow("stripe customer was not stored");
    expect(s.creates()).toBe(1);
  });
  it("Q4 profile row missing (deleted account): throws after create, no silent success", async () => {
    const s = stripeMock(); const d = db("missing");
    await expect(resolveStripeCustomer("u1", { read: d.read, create: s.create, claimIfNull: d.claimIfNull })).rejects.toThrow();
    expect(s.creates()).toBe(1);
  });
  it("Q5 loser whose create returned a different id returns the stored winner", async () => {
    let reads = 0; const stored: string | null = "cus_winner";
    const io = { read: async () => (reads++ === 0 ? null : stored), create: async () => "cus_loser", claimIfNull: async () => {} };
    expect(await resolveStripeCustomer("u1", io)).toBe("cus_winner");
  });
  it("Q6 N=8 concurrent callers with an idempotent Stripe make one customer and all return it", async () => {
    const s = stripeMock(); const d = db(null);
    const ids = await Promise.all(Array.from({ length: 8 }, () => resolveStripeCustomer("u1", { read: d.read, create: s.create, claimIfNull: d.claimIfNull })));
    expect(s.creates()).toBe(1);
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toBe(d.stored());
  });
  it("Q7 retry after a failed claim reuses the key and stores the same customer", async () => {
    const s = stripeMock(); let stored: string | null = null; let fail = true; const keys: (string | undefined)[] = [];
    const io = {
      read: async () => stored,
      create: async (k: string) => { keys.push(k); return s.create(k); },
      claimIfNull: async (id: string) => { if (fail) { fail = false; throw new Error("timeout"); } if (stored === null) stored = id; },
    };
    await expect(resolveStripeCustomer("u1", io)).rejects.toThrow("timeout");
    expect(await resolveStripeCustomer("u1", io)).toBe("cus_1");
    expect(s.creates()).toBe(1);
    expect(keys).toEqual(["customer-create:u1", "customer-create:u1"]);
  });
  it("Q8 a claim that fails silently (update error ignored) is caught by the re-read", async () => {
    const s = stripeMock(); const d = db(null);
    await expect(resolveStripeCustomer("u1", { read: d.read, create: s.create, claimIfNull: async () => { /* error swallowed */ } })).rejects.toThrow("stripe customer was not stored");
    expect(s.creates()).toBe(1);
  });
});
