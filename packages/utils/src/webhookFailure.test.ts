import { describe, expect, it } from "vitest";
import { RetryableQueryError } from "./stripeEvents.ts";
import {
  MigrationNotAppliedError,
  noteCaughtWebhookError,
  rpcMeansMigrationMissing,
  laundrySetupMismatch,
  walletSetupRecordsMismatch,
} from "./webhookFailure.ts";
import { classifySucceededCharge } from "./webhookMismatch.ts";
import type { StripeChargeView } from "./billing.ts";

describe("wallet card save", () => {
  it("writes no backend_errors row when the SetupIntent has no laundry_setup kind", async () => {
    const records: string[] = [];
    const metadata = {};
    if (walletSetupRecordsMismatch(metadata)) {
      records.push("unexpected setup");
    }
    expect(walletSetupRecordsMismatch(undefined)).toBe(false);
    expect(walletSetupRecordsMismatch({ kind: "laundry_setup" })).toBe(true);
    expect(records).toEqual([]);
  });

  it("rejects a laundry setup with no order id and keeps the lease", () => {
    expect(laundrySetupMismatch({ kind: "laundry_setup" }, "lease-setup", null, null)).toEqual({
      orderId: null,
      reason: "Missing order id",
      lease: "lease-setup",
    });
  });

  it("rejects a laundry setup for the wrong customer or a missing order and keeps the lease", () => {
    expect(laundrySetupMismatch(
      { kind: "laundry_setup", order_id: "ord_1" },
      "lease-setup",
      null,
      "Order not found",
    )).toEqual({
      orderId: "ord_1",
      reason: "Order not found",
      lease: "lease-setup",
    });
    expect(laundrySetupMismatch(
      { kind: "laundry_setup", order_id: "ord_1" },
      "lease-setup",
      "ord_1",
      "SetupIntent customer does not match the profile",
    )).toEqual({
      orderId: "ord_1",
      reason: "SetupIntent customer does not match the profile",
      lease: "lease-setup",
    });
  });
});

describe("noteCaughtWebhookError", () => {
  it("does not write a backend_errors row for a retryable database read", async () => {
    const records: string[] = [];
    const wrote = await noteCaughtWebhookError(
      new RetryableQueryError("canceling statement due to statement timeout"),
      async (message) => {
        records.push(message);
      },
    );
    expect(wrote).toBe(false);
    expect(records).toEqual([]);
  });

  it("does not write a row when migration 0013 is missing", async () => {
    const records: string[] = [];
    const wrote = await noteCaughtWebhookError(new MigrationNotAppliedError(), async (message) => {
      records.push(message);
    });
    expect(wrote).toBe(false);
    expect(records).toEqual([]);
    expect(rpcMeansMigrationMissing({
      code: "PGRST202",
      message: "Could not find the function public.record_stripe_mismatch",
    })).toBe(true);
  });

  it("records other caught errors", async () => {
    const records: string[] = [];
    const wrote = await noteCaughtWebhookError(new Error("orders update failed"), async (message) => {
      records.push(message);
    });
    expect(wrote).toBe(true);
    expect(records).toEqual(["orders update failed"]);
  });
});

describe("payment kind", () => {
  it("records an event with no metadata kind as unknown, not bags", () => {
    const view: StripeChargeView = {
      id: "pi_1",
      amount: 1800,
      amountReceived: 1800,
      currency: "usd",
      customerId: "cus_1",
      metadata: {},
    };
    const result = classifySucceededCharge({ kind: "", orderId: "ord_1", view, expected: null });
    expect(result).toMatchObject({ action: "mismatch", kind: "unknown", reason: "Unknown payment kind" });
    expect(result.kind).not.toBe("bags");
  });
});
