import { beforeEach, describe, expect, it, vi } from "vitest";
import { LAUNDRY_AUTHENTICATION_FAILURE } from "../../../packages/utils/src/laundryLedger.ts";

const USER = "a35af001-0000-4000-8000-0000000000af";

type PaymentRow = { failure_reason: string | null; created_at: number; stripe_payment_intent_id?: string | null; status?: string };

const state = {
  order: {
    id: "ord_1",
    user_id: USER,
    rush: false,
    promo_code: null,
    payment_status: "payment_needed",
    stripe_payment_method_id: "pm_1",
    paid: false,
    amount_cents: 1800,
    stripe_payment_intent_id: "pi_old",
    bag_count: 2,
    counted_at: "2026-01-01T00:00:00.000Z",
  },
  payments: [] as PaymentRow[],
  revealFailureOnClaim: false,
  revealFailureOnOffSession: false,
  createImpl: null as null | ((key: string) => Promise<{ id: string }>),
  confirmImpl: null as null | ((id: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>),
  commitAllowed: true,
  creates: [] as string[],
  confirms: [] as Array<{ id: string; params: Record<string, unknown> }>,
  rpcs: [] as string[],
};

const { stripe, rpc, from } = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  stripe: {
    paymentIntents: {
      create: vi.fn(),
      confirm: vi.fn(),
      retrieve: vi.fn(),
      cancel: vi.fn(),
    },
    paymentMethods: { retrieve: vi.fn() },
  },
}));

vi.mock("../_shared/clients.ts", () => ({
  stripe,
  adminClient: { from, rpc },
  stripeConfigured: () => true,
  userClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));

// rateLimit.ts imports the Deno npm specifier. Vitest cannot load that, same as clients.ts.
vi.mock("../_shared/rateLimit.ts", () => ({
  rateLimit: async () => null,
}));

import { retryOrder } from "./index.ts";

function env() {
  return (globalThis as unknown as { __laundryEnv: Map<string, string> }).__laundryEnv;
}

beforeEach(() => {
  state.order = {
    id: "ord_1",
    user_id: USER,
    rush: false,
    promo_code: null,
    payment_status: "payment_needed",
    stripe_payment_method_id: "pm_1",
    paid: false,
    amount_cents: 1800,
    stripe_payment_intent_id: "pi_old",
    bag_count: 2,
    counted_at: "2026-01-01T00:00:00.000Z",
  };
  state.payments = [{ failure_reason: LAUNDRY_AUTHENTICATION_FAILURE, created_at: 2, status: "failed" }];
  state.revealFailureOnClaim = false;
  state.revealFailureOnOffSession = false;
  state.createImpl = null;
  state.confirmImpl = null;
  state.commitAllowed = true;
  state.creates = [];
  state.confirms = [];
  state.rpcs = [];
  env().clear();
  env().set("LAUNDRY_3DS_HOLDS_ALLOWLIST", USER);
  stripe.paymentMethods.retrieve.mockResolvedValue({ id: "pm_1", customer: "cus_1" });
  stripe.paymentIntents.retrieve.mockImplementation(async (id: string) => ({
    id,
    status: id === "pi_old" ? "canceled" : "succeeded",
    amount: 1800,
    client_secret: `${id}_secret`,
    last_payment_error: null,
    customer: "cus_1",
  }));
  stripe.paymentIntents.cancel.mockResolvedValue({ status: "canceled" });
  stripe.paymentIntents.create.mockImplementation(async (_params: unknown, options: { idempotencyKey: string }) => {
    state.creates.push(options.idempotencyKey);
    if (state.createImpl) return state.createImpl(options.idempotencyKey);
    return { id: "pi_new" };
  });
  stripe.paymentIntents.confirm.mockImplementation(async (id: string, params: Record<string, unknown>) => {
    state.confirms.push({ id, params });
    if (state.revealFailureOnOffSession && params.off_session === true) {
      state.payments.push({ failure_reason: LAUNDRY_AUTHENTICATION_FAILURE, created_at: 3, status: "failed" });
      return { id, status: "requires_payment_method", client_secret: null, last_payment_error: { code: "payment_intent_authentication_failure" } };
    }
    if (state.confirmImpl) return state.confirmImpl(id, params);
    return { id, status: "requires_action", client_secret: `${id}_secret` };
  });
  from.mockImplementation((table: string) => {
    let ascending = false;
    const api = {
      select: () => api,
      eq: () => api,
      order: (_column: string, opts?: { ascending?: boolean }) => {
        ascending = opts?.ascending === true;
        return api;
      },
      limit: () => api,
      maybeSingle: async () => {
        if (table === "orders") return { data: state.order };
        if (table === "profiles") return { data: { stripe_customer_id: "cus_1" } };
        if (table === "payments") {
          const rows = state.payments.slice().sort((a, b) => ascending ? a.created_at - b.created_at : b.created_at - a.created_at);
          return { data: rows[0] ?? null };
        }
        return { data: null };
      },
      update: () => api,
    };
    return api;
  });
  rpc.mockImplementation(async (name: string, args?: Record<string, unknown>) => {
    state.rpcs.push(name);
    if (name === "prepare_laundry_charge") return { data: { allowed: true, reason: "ok", token: "tok_1" } };
    if (name === "claim_laundry_payment") {
      if (state.revealFailureOnClaim) {
        state.payments.push({ failure_reason: LAUNDRY_AUTHENTICATION_FAILURE, created_at: 5, status: "failed" });
      }
      return { data: { action: "claimed", payment_id: "pay_1", payment_intent_id: null } };
    }
    if (name === "attach_laundry_payment_intent") {
      state.order.stripe_payment_intent_id = String(args?.p_intent ?? "");
      return { data: null };
    }
    if (name === "commit_laundry_charge_intent") {
      if (!state.commitAllowed) return { data: { allowed: false, reason: "superseded" } };
      state.order.stripe_payment_intent_id = String(args?.p_intent ?? "");
      state.order.payment_status = "charging";
      return { data: { allowed: true, reason: "ok", token: null } };
    }
    if (name === "finish_laundry_charge") return { data: { applied: true } };
    if (name === "record_backend_error" || name === "record_open_backend_error") return { data: 1 };
    return { data: true, error: null };
  });
});

describe("owner retry handler", () => {
  it("Q1 a recorded failure confirms on-session even when the old PaymentIntent is canceled", async () => {
    const result = await retryOrder("ord_1", USER, false);
    expect(result.status).toBe(200);
    expect(state.confirms.at(-1)?.params.use_stripe_sdk).toBe(true);
    expect(state.confirms.at(-1)?.params.off_session).toBe(false);
  });

  it("Q2 the newest payment row wins", async () => {
    state.payments = [
      { failure_reason: null, created_at: 1, status: "canceled" },
      { failure_reason: LAUNDRY_AUTHENTICATION_FAILURE, created_at: 2, status: "failed" },
    ];
    const result = await retryOrder("ord_1", USER, false);
    expect(result.status).toBe(200);
    expect(state.confirms.at(-1)?.params.off_session).toBe(false);
  });

  it("Q3 the on-session result records the hold", async () => {
    await retryOrder("ord_1", USER, false);
    expect(state.rpcs).toContain("mark_laundry_authentication_required");
  });

  it("B-271 a confirm 5xx attaches the PaymentIntent before the 503, and the next tap does not create another", async () => {
    state.confirmImpl = async () => {
      throw Object.assign(new Error("upstream processed then 500"), { statusCode: 500 });
    };
    const first = await retryOrder("ord_1", USER, false);
    expect(first.status).toBe(503);
    expect(first.body.code).toBe("payment_provider_unavailable");
    expect(state.rpcs).toContain("attach_laundry_payment_intent");
    expect(state.rpcs).toContain("commit_laundry_charge_intent");
    expect(state.rpcs).toContain("release_laundry_charge");
    expect(state.order.stripe_payment_intent_id).toBe("pi_new");
    expect(state.creates).toEqual(["laundry-ord_1-pay_1"]);
    state.order.paid = true;
    state.order.payment_status = "paid";
    state.confirmImpl = null;
    const second = await retryOrder("ord_1", USER, false);
    expect(second.body.alreadyCharged).toBe(true);
    expect(state.creates).toEqual(["laundry-ord_1-pay_1"]);
  });

  it("B-271 a create 5xx is replayed with the same key and that PaymentIntent is attached", async () => {
    let n = 0;
    state.createImpl = async (key) => {
      n += 1;
      if (n === 1) throw Object.assign(new Error("create 500"), { statusCode: 500 });
      expect(key).toBe("laundry-ord_1-pay_1");
      return { id: "pi_replay" };
    };
    state.confirmImpl = async () => {
      throw Object.assign(new Error("confirm 500 after create"), { statusCode: 500 });
    };
    const result = await retryOrder("ord_1", USER, false);
    expect(result.status).toBe(503);
    expect(state.order.stripe_payment_intent_id).toBe("pi_replay");
    expect(state.creates.filter((key) => key === "laundry-ord_1-pay_1").length).toBe(2);
  });

  it("K1 false and an empty allowlist do not open an on-session hold", async () => {
    env().set("LAUNDRY_3DS_HOLDS_ENABLED", "false");
    const killed = await retryOrder("ord_1", USER, false);
    expect(killed.status).toBe(402);
    expect(state.confirms.some((call) => call.params.use_stripe_sdk === true)).toBe(false);
    expect(state.rpcs).not.toContain("mark_laundry_authentication_required");

    state.confirms = [];
    state.rpcs = [];
    env().delete("LAUNDRY_3DS_HOLDS_ENABLED");
    env().set("LAUNDRY_3DS_HOLDS_ALLOWLIST", "");
    const empty = await retryOrder("ord_1", USER, false);
    expect(empty.status).toBe(402);
    expect(state.confirms.some((call) => call.params.use_stripe_sdk === true)).toBe(false);
  });

  it("B-273 webhook at the claim and 30ms later both end on-session", async () => {
    state.payments = [];
    state.revealFailureOnClaim = true;
    const immediate = await retryOrder("ord_1", USER, false);
    expect(immediate.status).toBe(200);
    expect(state.confirms.every((call) => call.params.off_session === false)).toBe(true);

    state.order.payment_status = "payment_needed";
    state.order.stripe_payment_intent_id = "pi_old";
    state.order.paid = false;
    state.payments = [];
    state.revealFailureOnClaim = false;
    state.revealFailureOnOffSession = true;
    state.confirms = [];
    state.rpcs = [];
    const delayed = await retryOrder("ord_1", USER, false);
    expect(delayed.status).toBe(200);
    expect(state.confirms.some((call) => call.params.off_session === true)).toBe(true);
    expect(state.confirms.at(-1)?.params.off_session).toBe(false);
    expect(state.confirms.at(-1)?.params.use_stripe_sdk).toBe(true);
  });

  it("Q5 a normal confirm 5xx stays a provider 503", async () => {
    state.payments = [];
    state.confirmImpl = async () => {
      throw Object.assign(new Error("stripe down"), { statusCode: 500 });
    };
    const result = await retryOrder("ord_1", USER, false);
    expect(result.status).toBe(503);
    expect(result.body.code).toBe("payment_provider_unavailable");
    expect(state.rpcs).toContain("record_backend_error");
  });

  it("Q13 a refused commit releases the lock and does not return the client secret", async () => {
    state.commitAllowed = false;
    const result = await retryOrder("ord_1", USER, false);
    expect(result.status).toBe(409);
    expect(result.body.code).toBe("payment_in_progress");
    expect(state.rpcs).toContain("release_laundry_charge");
    expect(JSON.stringify(result.body)).not.toContain("secret");
  });
});
