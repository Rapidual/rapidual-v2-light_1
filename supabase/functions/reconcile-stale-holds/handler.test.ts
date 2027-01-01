import { beforeEach, describe, expect, it, vi } from "vitest";

const state = {
  signed: true,
  enabled: true,
  configured: true,
  claimError: null as string | null,
  rows: [] as { kind: string; row_id: string; stripe_payment_intent_id: string }[],
  status: "requires_capture",
};

const calls = { canceled: [] as string[], finished: [] as unknown[] };

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("../_shared/signedJob.ts", () => ({ signedByJob: async () => state.signed }));
vi.mock("../_shared/paymentGuard.ts", () => ({ paymentGuardSettings: async () => ({ enabled: state.enabled }) }));
vi.mock("../_shared/backendErrors.ts", () => ({ recordOpenBackendError: async () => undefined }));
vi.mock("../_shared/clients.ts", () => ({
  stripeConfigured: () => state.configured,
  stripe: {
    paymentIntents: {
      retrieve: async (id: string) => ({ id, status: state.status }),
      cancel: async (id: string) => {
        calls.canceled.push(id);
        return { id, status: "canceled" };
      },
    },
  },
  adminClient: {
    rpc: async (name: string, args: unknown) => {
      if (name === "claim_stale_holds") {
        if (state.claimError) return { data: null, error: { message: state.claimError } };
        return { data: state.rows, error: null };
      }
      if (name === "finish_stale_hold") {
        calls.finished.push(args);
        return { data: "released", error: null };
      }
      throw new Error(name);
    },
  },
}));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = () => handler()(new Request("http://local/reconcile-stale-holds", { method: "POST", body: "{}" }));

beforeEach(() => {
  state.signed = true;
  state.enabled = true;
  state.configured = true;
  state.claimError = null;
  state.rows = [{ kind: "job", row_id: "job_1", stripe_payment_intent_id: "pi_1" }];
  state.status = "requires_capture";
  calls.canceled = [];
  calls.finished = [];
});

describe("reconcile-stale-holds", () => {
  it("refuses a call that isn't signed", async () => {
    state.signed = false;
    expect((await post()).status).toBe(403);
  });
  it("does nothing while the payment guard is off", async () => {
    state.enabled = false;
    expect(await (await post()).json()).toEqual({ ok: true, skipped: true, code: "off" });
    expect(calls.canceled).toEqual([]);
  });
  it("cancels a hold Stripe is still holding", async () => {
    const res = await post();
    expect(await res.json()).toMatchObject({ ok: true, released: 1, left: 0 });
    expect(calls.canceled).toEqual(["pi_1"]);
    expect(calls.finished[0]).toMatchObject({ p_intent: "pi_1", p_outcome: "cancel" });
  });
  it("finishes a hold Stripe already canceled, without canceling it again", async () => {
    state.status = "canceled";
    await post();
    expect(calls.canceled).toEqual([]);
    expect(calls.finished[0]).toMatchObject({ p_outcome: "already_closed" });
  });
  it("leaves a charge that already succeeded", async () => {
    state.status = "succeeded";
    expect(await (await post()).json()).toMatchObject({ released: 0, left: 1 });
    expect(calls.canceled).toEqual([]);
    expect(calls.finished[0]).toMatchObject({ p_outcome: "left" });
  });
});
