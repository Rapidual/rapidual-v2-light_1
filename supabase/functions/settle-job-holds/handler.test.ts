import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { configured: true, signed: true, failed: [] as string[], settled: 3 };

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("../_shared/clients.ts", () => ({ stripeConfigured: () => state.configured }));
vi.mock("../_shared/signedJob.ts", () => ({ signedByJob: async () => state.signed }));
vi.mock("../_shared/jobPayments.ts", () => ({ settleEndedHolds: async () => ({ settled: state.settled, failed: state.failed }) }));
vi.mock("../_shared/backendErrors.ts", () => ({ recordOpenBackendError: async () => undefined }));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = () => handler()(new Request("http://local/settle-job-holds", { method: "POST", body: "{}" }));

beforeEach(() => {
  state.configured = true;
  state.signed = true;
  state.failed = [];
  state.settled = 3;
});

describe("settle-job-holds", () => {
  it("refuses a call that isn't signed", async () => {
    state.signed = false;
    expect((await post()).status).toBe(403);
  });
  it("does nothing when Stripe isn't set up", async () => {
    state.configured = false;
    expect((await post()).status).toBe(503);
  });
  it("gives back the holds that ended", async () => {
    expect(await (await post()).json()).toEqual({ ok: true, settled: 3 });
  });
  it("says so when a hold couldn't be released", async () => {
    state.failed = ["pi_1"];
    const res = await post();
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, settled: 3, failed: 1 });
  });
});
