import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { configured: true, signed: true, failed: [] as string[] };

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("../_shared/clients.ts", () => ({ stripeConfigured: () => state.configured }));
vi.mock("../_shared/signedJob.ts", () => ({ signedByJob: async () => state.signed }));
vi.mock("../_shared/shopPayments.ts", () => ({ settleShop: async () => ({ done: 2, later: 1, failed: state.failed }) }));
vi.mock("../_shared/backendErrors.ts", () => ({ recordOpenBackendError: async () => undefined }));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = () => handler()(new Request("http://local/settle-shop-orders", { method: "POST", body: "{}" }));

beforeEach(() => {
  state.configured = true;
  state.signed = true;
  state.failed = [];
  (globalThis as unknown as { __laundryEnv: Map<string, string> }).__laundryEnv.set("SHOP_ORDERS_SECRET", "job");
});

describe("settle-shop-orders", () => {
  it("refuses a call that isn't signed", async () => {
    state.signed = false;
    expect((await post()).status).toBe(403);
  });
  it("does nothing when Stripe isn't set up", async () => {
    state.configured = false;
    expect((await post()).status).toBe(503);
  });
  it("settles what it can", async () => {
    expect(await (await post()).json()).toEqual({ ok: true, done: 2, later: 1 });
  });
  it("says so when one order couldn't be settled", async () => {
    state.failed = ["ord_1"];
    const res = await post();
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, failed: 1 });
  });
});
