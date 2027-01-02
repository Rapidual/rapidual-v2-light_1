import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "a35af001-0000-4000-8000-0000000000af";
const ORDER = "b35af001-0000-4000-8000-0000000000af";
const REQUEST = "e35af001-0000-4000-8000-0000000000af";

const state = {
  user: { id: USER } as { id: string } | null,
  admin: true,
  configured: true,
  hint: "" as string,
  message: "",
  failure: null as string | null,
};

const calls = { rpc: [] as unknown[] };

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("../_shared/orderRefunds.ts", () => ({ refundSender: () => async () => undefined }));
vi.mock("../../../packages/utils/src/bagCountRefund.ts", () => ({
  sendRefunds: async () => ({ failure: state.failure, unknown: false }),
}));
vi.mock("../_shared/clients.ts", () => ({
  stripeConfigured: () => state.configured,
  userClient: () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
  adminClient: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { is_admin: state.admin } }),
        }),
      }),
    }),
    rpc: async (_name: string, args: unknown) => {
      calls.rpc.push(args);
      if (state.hint) return { data: null, error: { hint: state.hint, message: state.message } };
      return { data: [], error: null };
    },
  },
}));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = (body: unknown) => handler()(new Request("http://local/refund-order", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer user" },
  body: JSON.stringify(body),
}));
const refund = { orderId: ORDER, requestId: REQUEST, cents: 500, reason: "missing", note: "Bag short" };

beforeEach(() => {
  state.user = { id: USER };
  state.admin = true;
  state.configured = true;
  state.hint = "";
  state.message = "";
  state.failure = null;
  calls.rpc = [];
});

describe("refund-order", () => {
  it("asks a signed-out caller to sign in", async () => {
    state.user = null;
    expect((await post(refund)).status).toBe(401);
  });
  it("refuses anyone who isn't an admin", async () => {
    state.admin = false;
    expect((await post(refund)).status).toBe(403);
  });
  it("needs an order, an amount, and a request id", async () => {
    expect((await post({ orderId: ORDER, cents: 500 })).status).toBe(400);
  });
  it("refunds nothing when Stripe isn't set up", async () => {
    state.configured = false;
    expect((await post(refund)).status).toBe(503);
    expect(calls.rpc).toEqual([]);
  });
  it("tells the admin why the database refused", async () => {
    state.hint = "paid";
    state.message = "That order isn't paid.";
    const res = await post(refund);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ message: "That order isn't paid." });
  });
  it("records the refund before Stripe is asked", async () => {
    const res = await post(refund);
    expect(await res.json()).toEqual({ ok: true });
    expect(calls.rpc[0]).toMatchObject({ p_order: ORDER, p_cents: 500, p_admin: USER, p_request: REQUEST });
  });
  it("says when Stripe didn't send the refund", async () => {
    state.failure = "card_declined";
    const res = await post(refund);
    expect(res.status).toBe(502);
  });
});
