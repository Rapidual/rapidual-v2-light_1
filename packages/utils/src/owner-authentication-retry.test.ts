import { describe, expect, it } from "vitest";
import { LAUNDRY_AUTHENTICATION_FAILURE, laundryConfirmIdempotencyKey } from "./laundryLedger.ts";
import {
  customerDeclineMessage,
  laundryClientHold,
  runAuthenticationRetry,
  type AuthenticationRetryResult,
  type LaundryStripeClient,
} from "./charges.ts";

const orderId = "ord_1";
const paymentId = "pay_1";
const oldIntent = "pi_old";
const newIntent = "pi_new";

function harness(input: {
  live: { id: string; status: string; errorCode: string | null } | null;
  lastFailureReason: string | null;
  ownerRetry?: boolean;
  confirm?: () => Promise<{ status: string; client_secret?: string | null }>;
  create?: (idempotencyKey: string) => Promise<{ id: string }>;
  rereadFailure?: () => Promise<string | null>;
}) {
  const calls: string[] = [];
  const pages: string[] = [];
  const logs: string[] = [];
  const stripe: LaundryStripeClient = {
    paymentIntents: {
      cancel: async (id) => {
        calls.push(`cancel:${id}`);
        return { status: "canceled" };
      },
      create: async (_params, options) => {
        calls.push(`create:${options.idempotencyKey}`);
        if (input.create) return input.create(options.idempotencyKey);
        return { id: newIntent };
      },
      confirm: async (id, params, options) => {
        calls.push(`confirm:${id}:${JSON.stringify(params)}:${options.idempotencyKey}`);
        if (input.confirm) return input.confirm();
        return { status: "requires_action", client_secret: "pi_new_secret" };
      },
    },
  };
  const decline = async (intentId: string): Promise<AuthenticationRetryResult | null> => {
    await stripe.paymentIntents.cancel(intentId, {}, { idempotencyKey: `laundry-cancel-${intentId}` });
    return null;
  };
  return {
    calls,
    pages,
    logs,
    run: () => runAuthenticationRetry({
      stripe,
      ownerRetry: input.ownerRetry !== false,
      orderId,
      paymentMethodId: "pm_1",
      amountCents: 1800,
      customerId: "cus_1",
      userId: "user_1",
      bagCount: 2,
      live: input.live,
      lastFailureReason: input.lastFailureReason,
      rereadFailure: input.rereadFailure,
      decline,
      claimPayment: async () => {
        calls.push("claim");
        return { ok: true as const, paymentId, token: null };
      },
      recordStripe5xx: async (message) => {
        pages.push(message);
      },
      logStripe: (message) => {
        logs.push(message);
      },
    }),
  };
}

const onSession = {
  payment_method: "pm_1",
  off_session: false,
  use_stripe_sdk: true,
};

describe("owner authentication retry", () => {
  it("webhook first still confirms one on-session PaymentIntent", async () => {
    const run = harness({
      live: { id: oldIntent, status: "canceled", errorCode: null },
      lastFailureReason: LAUNDRY_AUTHENTICATION_FAILURE,
    });
    const result = await run.run();
    expect(result.status).toBe(200);
    expect(result.body.code).toBe("authentication_required");
    expect(result.body.clientSecret).toBe("pi_new_secret");
    expect(result.intentId).toBe(newIntent);
    expect(run.calls).toEqual([
      "claim",
      `create:laundry-${orderId}-${paymentId}`,
      `confirm:${newIntent}:${JSON.stringify(onSession)}:${laundryConfirmIdempotencyKey({ orderId, paymentId })}`,
    ]);
  });

  it("retry first declines the old PaymentIntent before the on-session confirm", async () => {
    const run = harness({
      live: { id: oldIntent, status: "requires_payment_method", errorCode: LAUNDRY_AUTHENTICATION_FAILURE },
      lastFailureReason: null,
    });
    const result = await run.run();
    expect(result.status).toBe(200);
    expect(result.body.paymentIntentId).toBe(newIntent);
    expect(run.calls[0]).toBe(`cancel:${oldIntent}`);
    expect(run.calls.indexOf("claim")).toBeGreaterThan(0);
    expect(run.calls.filter((call) => call.startsWith("confirm:")).length).toBe(1);
    expect(run.calls.at(-1)).toContain(`"off_session":false`);
    expect(run.calls.at(-1)).toContain(`"use_stripe_sdk":true`);
    expect(run.calls.at(-1)).toContain(laundryConfirmIdempotencyKey({ orderId, paymentId }));
    expect(run.calls.at(-1)).not.toContain(oldIntent);
  });

  it("a cron tick declines and does not confirm", async () => {
    const run = harness({
      live: { id: oldIntent, status: "requires_payment_method", errorCode: LAUNDRY_AUTHENTICATION_FAILURE },
      lastFailureReason: null,
      ownerRetry: false,
    });
    const result = await run.run();
    expect(result.status).toBe(402);
    expect(result.body.code).toBe("payment_needed");
    expect(run.calls).toEqual([`cancel:${oldIntent}`]);
  });

  it("a Stripe 5xx during confirm pages and does not push or return the raw text", async () => {
    const run = harness({
      live: { id: oldIntent, status: "canceled", errorCode: null },
      lastFailureReason: LAUNDRY_AUTHENTICATION_FAILURE,
      confirm: async () => {
        throw Object.assign(new Error("upstream connect error from stripe"), { statusCode: 500 });
      },
    });
    const result = await run.run();
    expect(result.status).toBe(503);
    expect(result.intentId).toBe(newIntent);
    expect(result.body).toEqual(laundryClientHold("payment_provider_unavailable"));
    expect(result.body["retry_after"]).toBe(30);
    expect(result.body["code"]).toBe("payment_provider_unavailable");
    expect(JSON.stringify(result.body)).not.toContain("upstream connect error");
    expect(run.pages).toEqual(["upstream connect error from stripe"]);
    expect(run.logs).toEqual([]);
  });

  it("a card decline returns fixed copy and logs Stripe's text", async () => {
    const run = harness({
      live: { id: oldIntent, status: "canceled", errorCode: null },
      lastFailureReason: LAUNDRY_AUTHENTICATION_FAILURE,
      confirm: async () => {
        throw Object.assign(new Error("Your card has insufficient funds."), { statusCode: 402, code: "insufficient_funds" });
      },
    });
    const result = await run.run();
    expect(result.status).toBe(402);
    expect(result.body.message).toBe(customerDeclineMessage("insufficient_funds"));
    expect(result.body.message).not.toContain("insufficient funds");
    expect(run.logs).toEqual(["Your card has insufficient funds."]);
    expect(customerDeclineMessage("card_declined_unknown")).toBe("The card was declined. You can try another card.");
  });

  it("replays a create 5xx with the same idempotency key and keeps that PaymentIntent", async () => {
    let attempts = 0;
    const run = harness({
      live: { id: oldIntent, status: "canceled", errorCode: null },
      lastFailureReason: LAUNDRY_AUTHENTICATION_FAILURE,
      create: async (idempotencyKey) => {
        attempts += 1;
        if (attempts === 1) throw Object.assign(new Error("stripe 500 on create"), { statusCode: 500 });
        expect(idempotencyKey).toBe(`laundry-${orderId}-${paymentId}`);
        return { id: "pi_replay" };
      },
    });
    const result = await run.run();
    expect(result.intentId).toBe("pi_replay");
    expect(run.calls.filter((call) => call.startsWith("create:")).length).toBe(2);
    expect(run.calls.filter((call) => call.startsWith("confirm:")).length).toBe(1);
    expect(run.calls.at(-1)).toContain("confirm:pi_replay:");
  });

  it("a failure recorded during the claim still confirms on-session", async () => {
    const run = harness({
      live: { id: oldIntent, status: "canceled", errorCode: null },
      lastFailureReason: null,
      rereadFailure: async () => LAUNDRY_AUTHENTICATION_FAILURE,
    });
    const result = await run.run();
    expect(result.status).toBe(200);
    expect(run.calls.at(-1)).toContain(`"off_session":false`);
  });
});
