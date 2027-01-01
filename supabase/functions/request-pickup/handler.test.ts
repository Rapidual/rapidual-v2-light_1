import { beforeEach, describe, expect, it, vi } from "vitest";
import { quoteLaundryCharge } from "../../../packages/utils/src/billing.ts";

const USER = "a35af001-0000-4000-8000-0000000000af";
const ADDRESS = "c35af001-0000-4000-8000-0000000000af";
const REQUEST = "e35af001-0000-4000-8000-0000000000af";
const JOB = "b35af001-0000-4000-8000-0000000000af";

const state = {
  configured: true,
  user: { id: USER, email: "casey@example.test" } as { id: string; email: string } | null,
  job: { id: JOB, state: "requested" } as { id: string; state: string } | null,
  holdIntent: null as string | null,
  hint: "" as string,
  methodCustomer: "cus_1",
};

const calls = { rpc: [] as { name: string; args: Record<string, unknown> }[], created: [] as unknown[] };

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
  rpc: async (name: string, args: Record<string, unknown>) => {
    calls.rpc.push({ name, args });
    if (state.hint && (name === "open_job" || name === "open_job_with_code")) {
      throw Object.assign(new Error(state.hint), { hint: state.hint });
    }
    if (name === "check_pickup_code") return { priced: null, say: null };
    if (name === "open_job" || name === "open_job_with_code") return { id: JOB, state: "requested" };
    if (name === "start_job_hold") return { id: "chg_1", amount_cents: quoteLaundryCharge(2).amountCents, stripe_payment_intent_id: null };
    if (name === "attach_job_charge" || name === "job_hold_placed") return { state: "searching" };
    throw new Error(name);
  },
}));
vi.mock("../_shared/clients.ts", () => ({
  stripeConfigured: () => state.configured,
  userClient: () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
  adminClient: {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (table === "jobs") return { data: state.job };
              if (table === "job_charges") return { data: state.holdIntent ? { stripe_payment_intent_id: state.holdIntent, status: "open" } : null };
              return { data: null };
            },
          }),
          maybeSingle: async () => ({ data: null }),
        }),
      }),
    }),
  },
  customerErrorResponse: () => null,
  ensureCustomer: async () => "cus_1",
  stripe: {
    paymentIntents: {
      retrieve: async () => ({ id: "pi_job", status: "requires_payment_method", amount: 1000, client_secret: "sec", payment_method: null, latest_charge: null, last_payment_error: null }),
      create: async (params: unknown) => {
        calls.created.push(params);
        return { id: "pi_job", client_secret: "sec" };
      },
    },
    paymentMethods: { retrieve: async () => ({ id: "pm_1", customer: state.methodCustomer }) },
    ephemeralKeys: { create: async () => ({ secret: "ek" }) },
  },
}));

await import("./index.ts");

const handler = () => (globalThis as unknown as { __edgeHandler: (req: Request) => Promise<Response> }).__edgeHandler;
const post = (body: unknown) => handler()(new Request("http://local/request-pickup", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer user" },
  body: JSON.stringify(body),
}));
const request = { action: "request", requestId: REQUEST, addressId: ADDRESS, bags: 2, seenCents: quoteLaundryCharge(2).amountCents };

beforeEach(() => {
  state.configured = true;
  state.user = { id: USER, email: "casey@example.test" };
  state.job = { id: JOB, state: "requested" };
  state.holdIntent = null;
  state.hint = "";
  state.methodCustomer = "cus_1";
  calls.rpc = [];
  calls.created = [];
});

describe("request-pickup", () => {
  it("refuses when Stripe isn't set up", async () => {
    state.configured = false;
    expect((await post({ action: "request" })).status).toBe(503);
  });
  it("asks a signed-out customer to sign in", async () => {
    state.user = null;
    expect((await post({ action: "request" })).status).toBe(401);
  });
  it("refuses a body that isn't a request", async () => {
    expect((await post(null)).status).toBe(400);
  });
  it("opens a hold for the server price, not a number from the phone", async () => {
    const res = await post(request);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, jobId: JOB, amountCents: quoteLaundryCharge(2).amountCents, clientSecret: "sec" });
    expect(calls.rpc.find((c) => c.name === "open_job")?.args).toMatchObject({
      p_user: USER, p_bags: 2, p_bag_cents: quoteLaundryCharge(2).amountCents, p_seen_cents: quoteLaundryCharge(2).amountCents,
    });
    expect(calls.created[0]).toMatchObject({ capture_method: "manual", metadata: { kind: "job_hold", job_id: JOB } });
  });
  it("says when pick up now is closed", async () => {
    state.hint = "hours";
    const res = await post(request);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "hours" });
    expect(calls.created).toEqual([]);
  });
  it("won't charge a card that isn't on the account", async () => {
    state.methodCustomer = "cus_other";
    expect((await post({ ...request, paymentMethodId: "pm_1" })).status).toBe(409);
  });
  it("hides a pickup that isn't this customer's", async () => {
    state.job = null;
    expect((await post({ action: "confirm", jobId: JOB })).status).toBe(404);
  });
  it("won't confirm when there is no hold yet", async () => {
    const res = await post({ action: "confirm", jobId: JOB });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "no_hold" });
  });
});
