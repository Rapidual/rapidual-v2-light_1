import { describe, expect, it } from "vitest";
import {
  DryRunStripe,
  accountReadiness,
  executeBatchTransfers,
  handleStripeWebhook,
  stripeFromEnv,
} from "./index.ts";

describe("Stripe Connect Express adapter", () => {
  it("treats an account as ready only when charges and payouts are both enabled", () => {
    expect(accountReadiness({ id: "acct", charges_enabled: true, payouts_enabled: true }).ready).toBe(true);
    expect(accountReadiness({ id: "acct", charges_enabled: true, payouts_enabled: false }).ready).toBe(false);
  });

  it("creates an onboarding link and stays idempotent on transfer retries in dry-run", async () => {
    const stripe = new DryRunStripe();
    const account = await stripe.createExpressAccount({ payeeKind: "driver", payeeId: "drv_1" });
    const link = await stripe.createOnboardingLink({
      accountId: account.id,
      refreshUrl: "https://example.test/refresh",
      returnUrl: "https://example.test/return",
    });
    expect(link.url).toContain(account.id);
    const first = await executeBatchTransfers(stripe, [{
      payeeKind: "driver",
      payeeId: "drv_1",
      amountCents: 1500,
      stripeAccountId: account.id,
    }], "weekly:2026-12-21");
    const second = await executeBatchTransfers(stripe, [{
      payeeKind: "driver",
      payeeId: "drv_1",
      amountCents: 1500,
      stripeAccountId: account.id,
    }], "weekly:2026-12-21");
    expect(first[0]?.ok).toBe(true);
    expect(second[0]?.ok).toBe(true);
    expect(stripe.calls.filter((call) => call.method === "transfers.create")).toHaveLength(1);
  });

  it("handles Connect and dispute webhook events without a network call", () => {
    const updated = handleStripeWebhook({
      id: "evt_1",
      type: "account.updated",
      data: { object: { id: "acct_1", charges_enabled: true, payouts_enabled: true } },
    });
    expect(updated.kind).toBe("account.updated");
    expect(updated.payoutsEnabled).toBe(true);
    const dispute = handleStripeWebhook({
      id: "evt_2",
      type: "charge.dispute.created",
      data: { object: { id: "dp_1", amount: 1200 } },
    });
    expect(dispute.kind).toBe("charge.dispute.created");
    expect(dispute.amountCents).toBe(1200);
    expect(handleStripeWebhook({ id: "evt_3", type: "invoice.paid", data: { object: {} } }).kind).toBe("ignored");
  });

  it("falls back to dry-run when no Stripe secret is configured", () => {
    const port = stripeFromEnv({ get: () => undefined }, false);
    expect(port).toBeInstanceOf(DryRunStripe);
  });
});
