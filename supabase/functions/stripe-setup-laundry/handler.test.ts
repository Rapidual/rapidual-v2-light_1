import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "a35af001-0000-4000-8000-0000000000af";
const ORDER = "b35af001-0000-4000-8000-0000000000af";

const state = {
  configured: true,
  user: { id: USER, email: "casey@example.test" } as { id: string; email: string } | null,
  order: { id: ORDER, user_id: USER, payment_status: "pending", paid: false, counted_at: null } as Record<string, unknown> | null,
};

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("../_shared/checkoutIntegrity.ts", () => ({
  checkoutIntegrityOn: async () => false,
  clientMoneyFields: () => [],
  laundrySetupIdempotencyKey: () => "setup",
}));
vi.mock("../_shared/deletionPending.ts", () => ({ refuseIfDeletionPending: async () => null }));
vi.mock("../_shared/clients.ts", () => ({
  stripeConfigured: () => state.configured,
  userClient: () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
  customerErrorResponse: () => null,
  ensureCustomer: async () => "cus_1",
  adminClient: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: state.order }),
          }),
        }),
      }),
    }),
    rpc: async () => ({ data: null, error: null }),
  },
  stripe: {
    setupIntents: { create: async () => ({ id: "seti_1", client_secret: "sec" }), retrieve: async () => ({}) },
    paymentMethods: { retrieve: async () => ({ card: { fingerprint: null } }) },
    ephemeralKeys: { create: async () => ({ secret: "ek" }) },
  },
}));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = (body: unknown) => handler()(new Request("http://local/stripe-setup-laundry", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer user" },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  state.configured = true;
  state.user = { id: USER, email: "casey@example.test" };
  state.order = { id: ORDER, user_id: USER, payment_status: "pending", paid: false, counted_at: null };
});

describe("stripe-setup-laundry", () => {
  it("says payments aren't set up, and does not charge", async () => {
    state.configured = false;
    const res = await post({ orderId: ORDER });
    // This function answers 200 with ok:false when Stripe is missing. Other payment functions use 503.
    expect(await res.json()).toMatchObject({ ok: false, code: "not_configured" });
  });
  it("needs the order", async () => {
    expect((await post({})).status).toBe(400);
  });
  it("asks a signed-out customer to sign in", async () => {
    state.user = null;
    expect((await post({ orderId: ORDER })).status).toBe(401);
  });
  it("hides an order that isn't theirs", async () => {
    state.order = null;
    expect((await post({ orderId: ORDER })).status).toBe(404);
  });
  it("won't save a card on an order that's already charged", async () => {
    state.order = { id: ORDER, user_id: USER, payment_status: "charged", paid: true, counted_at: null };
    expect((await post({ orderId: ORDER })).status).toBe(409);
  });
});
