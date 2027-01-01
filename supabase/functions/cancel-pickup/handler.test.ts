import { beforeEach, describe, expect, it, vi } from "vitest";

const state = {
  configured: true,
  user: { id: "u1" } as { id: string } | null,
  job: { user_id: "u1" } as { user_id: string } | null,
  admin: false,
  hint: "" as string,
};

const calls = { rpc: [] as { name: string; args: Record<string, unknown> }[] };

vi.mock("../_shared/rateLimit.ts", () => ({ rateLimit: async () => null }));
vi.mock("../_shared/backendErrors.ts", () => ({ recordBackendError: async () => undefined }));
vi.mock("../_shared/jobPayments.ts", () => ({
  rpc: async (name: string, args: Record<string, unknown>) => {
    calls.rpc.push({ name, args });
    if (state.hint) throw Object.assign(new Error(state.hint), { hint: state.hint });
    return { state: "canceled", cancel_fee_cents: 0 };
  },
  settleEndedHolds: async () => undefined,
}));
vi.mock("../_shared/clients.ts", () => ({
  stripeConfigured: () => state.configured,
  userClient: () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
  adminClient: {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: table === "jobs" ? state.job : { is_admin: state.admin } }),
        }),
      }),
    }),
  },
}));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const JOB = "a35af001-0000-4000-8000-0000000000af";
const post = (body: unknown) => handler()(new Request("http://local/cancel-pickup", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer user" },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  state.configured = true;
  state.user = { id: "u1" };
  state.job = { user_id: "u1" };
  state.admin = false;
  state.hint = "";
  calls.rpc = [];
});

describe("cancel-pickup", () => {
  it("refuses when Stripe isn't set up", async () => {
    state.configured = false;
    expect((await post({ jobId: JOB, agreedCents: 0 })).status).toBe(503);
  });
  it("asks a signed-out customer to sign in", async () => {
    state.user = null;
    expect((await post({ jobId: JOB, agreedCents: 0 })).status).toBe(401);
  });
  it("needs the job", async () => {
    expect((await post({ agreedCents: 0 })).status).toBe(400);
  });
  it("hides someone else's pickup", async () => {
    state.job = { user_id: "other" };
    expect((await post({ jobId: JOB, agreedCents: 0 })).status).toBe(404);
  });
  it("cancels the customer's own pickup for the fee they agreed to", async () => {
    const res = await post({ jobId: JOB, agreedCents: 0 });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, feeCents: 0 });
    expect(calls.rpc[0]).toMatchObject({ name: "cancel_job", args: { p_job: JOB, p_actor: "customer", p_agreed_cents: 0 } });
  });
  it("lets an admin cancel someone else's pickup, as admin", async () => {
    state.job = { user_id: "other" };
    state.admin = true;
    expect((await post({ jobId: JOB, agreedCents: 0 })).status).toBe(200);
    expect(calls.rpc[0]?.args).toMatchObject({ p_actor: "admin" });
  });
  it("asks again when the cancel fee went up", async () => {
    state.hint = "500";
    const res = await post({ jobId: JOB, agreedCents: 0 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "fee_changed", feeCents: 500 });
  });
  it("won't cancel after the bags are picked up", async () => {
    state.hint = "too_late";
    const res = await post({ jobId: JOB, agreedCents: 0 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "too_late" });
  });
});
