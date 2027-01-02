import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "a35af001-0000-4000-8000-0000000000af";
const ADDRESS = "c35af001-0000-4000-8000-0000000000af";
const ITEM = "d35af001-0000-4000-8000-0000000000af";
const REQUEST = "e35af001-0000-4000-8000-0000000000af";
const ORDER = "b35af001-0000-4000-8000-0000000000af";

const state = {
  configured: true,
  user: { id: USER, email: "casey@example.test" } as { id: string; email: string } | null,
  quote: { problem: null, total_cents: 2000, hold_cents: 2500 },
  hint: "" as string,
  orderState: "placing",
  methodCustomer: "cus_1",
};

const calls = { rpc: [] as { name: string; args: Record<string, unknown> }[], created: [] as unknown[] };

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("../_shared/paymentGuard.ts", () => ({ refuseIfCardBlocked: async () => null, refuseIfGuarded: async () => null }));
vi.mock("../_shared/backendErrors.ts", () => ({ recordBackendError: async () => undefined }));
vi.mock("../_shared/hubsHosted.ts", () => ({ loadHostedHubs: async () => [], hostedHubForStops: () => null }));
vi.mock("../_shared/pickBranch.ts", () => ({ pickBranches: () => ({ branches: { target: "store" } }), pointsFor: () => [], routesFor: () => [] }));
vi.mock("../_shared/routingMatrix.ts", () => ({ createMatrixGate: () => ({ matrixFor: async () => ({}) }) }));
vi.mock("../_shared/jobPayments.ts", () => ({
  rpc: async (name: string, args: Record<string, unknown>) => {
    calls.rpc.push({ name, args });
    if (state.hint && (name === "quote_same_day" || name === "open_same_day_order" || name === "quote_same_day_with_code")) {
      throw Object.assign(new Error(state.hint), { hint: state.hint });
    }
    if (name === "same_day_branches") return [];
    if (name === "quote_same_day" || name === "quote_same_day_with_code") return state.quote;
    if (name === "open_same_day_order" || name === "open_same_day_order_with_code") {
      return { order_id: ORDER, state: state.orderState, payment_id: "pay_1", held_cents: 2500, intent_id: null };
    }
    if (name === "mark_shop_money" || name === "attach_shop_payment") return null;
    throw new Error(name);
  },
}));
vi.mock("../_shared/clients.ts", () => ({
  stripeConfigured: () => state.configured,
  userClient: () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
  adminClient: { from: () => ({ select: () => ({ eq: () => ({ in: () => ({ order: async () => ({ data: [] }) }) }) }) }) },
  customerErrorResponse: () => null,
  ensureCustomer: async () => "cus_1",
  stripe: {
    paymentIntents: {
      create: async (params: unknown) => {
        calls.created.push(params);
        return { id: "pi_sd", client_secret: "sec", livemode: false };
      },
      retrieve: async () => ({ id: "pi_sd", client_secret: "sec", livemode: false }),
    },
    paymentMethods: { retrieve: async () => ({ id: "pm_1", customer: state.methodCustomer }) },
    ephemeralKeys: { create: async () => ({ secret: "ek" }) },
  },
}));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = (body: unknown) => handler()(new Request("http://local/same-day-checkout", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer user" },
  body: JSON.stringify(body),
}));
const items = [{ itemId: ITEM, qty: 1 }];

beforeEach(() => {
  state.configured = true;
  state.user = { id: USER, email: "casey@example.test" };
  state.hint = "";
  state.orderState = "placing";
  state.methodCustomer = "cus_1";
  calls.rpc = [];
  calls.created = [];
});

describe("same-day-checkout", () => {
  it("quotes without Stripe", async () => {
    state.configured = false;
    const res = await post({ action: "quote", addressId: ADDRESS, items });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, quote: { total_cents: 2000 } });
  });
  it("quotes a laundry bundle with the flag the price uses", async () => {
    await post({ action: "quote", addressId: ADDRESS, items, bundle: true });
    expect(calls.rpc.find((c) => c.name === "quote_same_day")?.args).toMatchObject({ p_bundle: true, p_user: USER });
  });
  it("quotes with a code through the code price", async () => {
    await post({ action: "quote", addressId: ADDRESS, items, code: " SAVE " });
    expect(calls.rpc.some((c) => c.name === "quote_same_day_with_code" && c.args.p_code === "SAVE")).toBe(true);
  });
  it("says when same-day ordering is past the cutoff", async () => {
    state.hint = "cutoff";
    const res = await post({ action: "quote", addressId: ADDRESS, items });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "cutoff", message: "It's too late for today. We'll keep your cart." });
  });
  it("won't open an order without Stripe", async () => {
    state.configured = false;
    const res = await post({ action: "order", addressId: ADDRESS, items, requestId: REQUEST, seenCents: 2500 });
    expect(res.status).toBe(503);
  });
  it("asks a signed-out shopper to sign in", async () => {
    state.user = null;
    expect((await post({ action: "quote", addressId: ADDRESS, items })).status).toBe(401);
  });
  it("refuses a cart that isn't a cart", async () => {
    expect((await post({ action: "quote", addressId: "nope", items: [] })).status).toBe(400);
  });
  it("opens a hold for a valid order, marked as same-day", async () => {
    const res = await post({ action: "order", addressId: ADDRESS, items, requestId: REQUEST, seenCents: 2500 });
    expect(await res.json()).toMatchObject({ ok: true, orderId: ORDER, amountCents: 2500 });
    expect(calls.created[0]).toMatchObject({
      amount: 2500, capture_method: "manual", metadata: { kind: "shop_hold", same_day: "true", shop_order_id: ORDER },
    });
    expect(calls.rpc.find((c) => c.name === "mark_shop_money")?.args).toMatchObject({ p_live: false });
  });
  it("won't charge a card that isn't on the account", async () => {
    state.methodCustomer = "cus_other";
    const res = await post({ action: "order", addressId: ADDRESS, items, requestId: REQUEST, seenCents: 2500, paymentMethodId: "pm_1" });
    expect(res.status).toBe(409);
  });
  it("doesn't open a second hold when the same request already placed", async () => {
    state.orderState = "placed";
    expect(await (await post({ action: "order", addressId: ADDRESS, items, requestId: REQUEST, seenCents: 2500 })).json())
      .toEqual({ ok: true, orderId: ORDER, state: "placed" });
    expect(calls.created).toEqual([]);
  });
});
