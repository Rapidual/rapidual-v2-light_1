import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "a35af001-0000-4000-8000-0000000000af";
const ORDER = "b35af001-0000-4000-8000-0000000000af";

const state = {
  configured: true,
  user: { id: USER } as { id: string } | null,
  owned: true,
  claim: { ok: false, code: "not_delivered", payment_intent_id: null, payment_method_id: null } as Record<string, unknown>,
};

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("../_shared/clients.ts", () => ({
  stripeConfigured: () => state.configured,
  userClient: () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: state.owned ? { id: ORDER } : null }),
        }),
      }),
    }),
  }),
  adminClient: {
    rpc: async () => ({ data: state.claim, error: null }),
  },
  stripe: { paymentIntents: { create: async () => ({}), retrieve: async () => ({}), cancel: async () => ({}) } },
}));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = (body: unknown) => handler()(new Request("http://local/stripe-charge-tip", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer user" },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  state.configured = true;
  state.user = { id: USER };
  state.owned = true;
  state.claim = { ok: false, code: "not_delivered", payment_intent_id: null, payment_method_id: null };
});

describe("stripe-charge-tip", () => {
  it("refuses when Stripe isn't set up", async () => {
    state.configured = false;
    expect((await post({ orderId: ORDER, tipCents: 300 })).status).toBe(503);
  });
  it("refuses a tip that isn't a tip", async () => {
    expect((await post({ orderId: ORDER, tipCents: 1 })).status).toBe(400);
    expect((await post({ orderId: "", tipCents: 300 })).status).toBe(400);
  });
  it("asks a signed-out customer to sign in", async () => {
    state.user = null;
    expect((await post({ orderId: ORDER, tipCents: 300 })).status).toBe(401);
  });
  it("hides an order that isn't theirs", async () => {
    state.owned = false;
    expect((await post({ orderId: ORDER, tipCents: 300 })).status).toBe(404);
  });
  it("won't tip an order that isn't delivered", async () => {
    const res = await post({ orderId: ORDER, tipCents: 300 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, code: "not_delivered" });
  });
  it("won't tip an order that isn't paid", async () => {
    state.claim = { ok: false, code: "unpaid", payment_intent_id: null, payment_method_id: null };
    expect((await post({ orderId: ORDER, tipCents: 300 })).status).toBe(409);
  });
});
