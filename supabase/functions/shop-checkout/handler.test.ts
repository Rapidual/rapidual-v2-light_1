import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = "a35af001-0000-4000-8000-0000000000af";
const ORDER = "b35af001-0000-4000-8000-0000000000af";
const ADDRESS = "c35af001-0000-4000-8000-0000000000af";
const PRODUCT = "d35af001-0000-4000-8000-0000000000af";
const REQUEST = "e35af001-0000-4000-8000-0000000000af";

const state = {
  configured: true,
  user: { id: USER, email: "casey@example.test" } as { id: string; email: string } | null,
  intentStatus: "requires_capture",
  intentId: "pi_shop" as string | null,
  orderState: "placing",
  methodCustomer: "cus_1",
  hint: "" as string,
  details: "" as string,
};

const calls = { rpc: [] as { name: string; args: unknown }[], created: [] as unknown[] };

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("../_shared/checkoutIntegrity.ts", () => ({ checkoutIntegrityOn: async () => false, clientMoneyFields: () => [] }));
vi.mock("../_shared/paymentGuard.ts", () => ({
  refuseIfCardBlocked: async () => null,
  refuseIfGuarded: async () => null,
  recoveryWhenGuarded: async () => null,
  recordCardFailure: async () => undefined,
}));
vi.mock("../_shared/backendErrors.ts", () => ({ recordBackendError: async () => undefined }));
vi.mock("../_shared/jobPayments.ts", () => ({
  rpc: async (name: string, args: unknown) => {
    calls.rpc.push({ name, args });
    if (state.hint && name === "open_shop_order") {
      throw Object.assign(new Error(state.hint), { hint: state.hint, details: state.details });
    }
    if (name === "shop_payment_intent") return state.intentId;
    if (name === "shop_hold_placed") return "placed";
    if (name === "open_shop_order") {
      return { order_id: ORDER, state: state.orderState, payment_id: "pay_1", held_cents: 2400, intent_id: null };
    }
    if (name === "attach_shop_payment") return null;
    throw new Error(name);
  },
}));
vi.mock("../_shared/clients.ts", () => ({
  stripeConfigured: () => state.configured,
  userClient: () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
  customerErrorResponse: () => null,
  ensureCustomer: async () => "cus_1",
  stripe: {
    paymentIntents: {
      retrieve: async () => ({ id: "pi_shop", status: state.intentStatus, amount: 2400, client_secret: "sec", last_payment_error: null }),
      create: async (params: unknown) => {
        calls.created.push(params);
        return { id: "pi_shop", client_secret: "sec" };
      },
    },
    paymentMethods: { retrieve: async () => ({ id: "pm_1", customer: state.methodCustomer }) },
    ephemeralKeys: { create: async () => ({ secret: "ek" }) },
  },
}));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = (body: unknown, auth = true) => handler()(new Request("http://local/shop-checkout", {
  method: "POST",
  headers: { "content-type": "application/json", ...(auth ? { authorization: "Bearer user" } : {}) },
  body: JSON.stringify(body),
}));
const cart = { action: "order", requestId: REQUEST, addressId: ADDRESS, items: [{ productId: PRODUCT, qty: 1 }], seenCents: 2400 };

beforeEach(() => {
  state.configured = true;
  state.user = { id: USER, email: "casey@example.test" };
  state.intentStatus = "requires_capture";
  state.intentId = "pi_shop";
  state.orderState = "placing";
  state.methodCustomer = "cus_1";
  state.hint = "";
  state.details = "";
  calls.rpc = [];
  calls.created = [];
});

describe("shop-checkout", () => {
  it("refuses when Stripe isn't set up", async () => {
    state.configured = false;
    const res = await post({ action: "order" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, code: "not_configured" });
  });
  it("asks a signed-out shopper to sign in", async () => {
    state.user = null;
    expect((await post({ action: "order" })).status).toBe(401);
  });
  it("refuses a cart that isn't a cart", async () => {
    const res = await post({ action: "order", requestId: "nope", addressId: ADDRESS, items: [], seenCents: 1 });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "items" });
  });
  it("opens a hold for a valid cart, for the total the shopper saw", async () => {
    const res = await post(cart);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, orderId: ORDER, amountCents: 2400, clientSecret: "sec" });
    expect(calls.rpc.find((c) => c.name === "open_shop_order")?.args).toMatchObject({
      p_user: USER, p_address: ADDRESS, p_seen_cents: 2400, p_request: REQUEST,
      p_items: [{ product_id: PRODUCT, qty: 1, if_out: "refund" }],
    });
    expect(calls.created[0]).toMatchObject({ amount: 2400, capture_method: "manual", metadata: { kind: "shop_hold", shop_order_id: ORDER } });
  });
  it("keeps a swap choice the shopper made", async () => {
    await post({ ...cart, items: [{ productId: PRODUCT, qty: 2, ifOut: "swap" }] });
    expect(calls.rpc.find((c) => c.name === "open_shop_order")?.args).toMatchObject({
      p_items: [{ product_id: PRODUCT, qty: 2, if_out: "swap" }],
    });
  });
  it("tells the shopper when ordering is closed, and does not open a hold", async () => {
    state.hint = "hours";
    const res = await post(cart);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, code: "hours" });
    expect(calls.created).toEqual([]);
  });
  it("asks the shopper to check a total that changed", async () => {
    state.hint = "price";
    const res = await post(cart);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "price", message: "The total changed. Check it and try again." });
  });
  it("won't charge a card that isn't on the account", async () => {
    state.methodCustomer = "cus_other";
    const res = await post({ ...cart, paymentMethodId: "pm_1" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ message: "That card isn't on your account" });
  });
  it("doesn't open a second hold when the same request already placed", async () => {
    state.orderState = "placed";
    const res = await post(cart);
    expect(await res.json()).toEqual({ ok: true, orderId: ORDER, state: "placed" });
    expect(calls.created).toEqual([]);
  });
  it("won't confirm a hold Stripe hasn't placed", async () => {
    state.intentStatus = "requires_payment_method";
    const res = await post({ action: "confirm", orderId: ORDER });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "no_hold" });
  });
  it("hides an order that isn't this shopper's", async () => {
    state.intentId = null;
    expect((await post({ action: "confirm", orderId: ORDER })).status).toBe(404);
  });
  it("tells the stores once Stripe has the hold", async () => {
    const res = await post({ action: "confirm", orderId: ORDER });
    expect(await res.json()).toMatchObject({ ok: true, orderId: ORDER, state: "placed" });
    expect(calls.rpc.find((c) => c.name === "shop_hold_placed")?.args).toMatchObject({ p_intent: "pi_shop", p_amount: 2400 });
  });
});
