import { describe, expect, it, vi } from "vitest";

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;

describe("stripe-charge-bag", () => {
  it("is retired and does not charge", async () => {
    const res = await handler()(new Request("http://local/stripe-charge-bag", { method: "POST", body: "{}" }));
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ ok: false, code: "charge_after_count" });
  });
});
