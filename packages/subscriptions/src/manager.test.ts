import { describe, expect, it } from "vitest";
import { handleManagerAction, memoryManagerStore } from "./manager.ts";
import { runScheduler, memorySchedulerStore } from "./scheduler.ts";
import { createConsumerPlan } from "./plans.ts";
import { recurringSubscriptionsEnabled } from "./flag.ts";

const userId = "11111111-1111-4111-8111-111111111111";

describe("feature flag", () => {
  it("defaults closed unless enabled is true", () => {
    expect(recurringSubscriptionsEnabled(false)).toBe(false);
    expect(recurringSubscriptionsEnabled({ enabled: false })).toBe(false);
    expect(recurringSubscriptionsEnabled({ enabled: true })).toBe(true);
  });
});

describe("subscriptions manager", () => {
  it("refuses writes while the flag is off", async () => {
    const store = memoryManagerStore({ enabled: false });
    const result = await handleManagerAction(store, {
      action: "create_plan",
      userId,
      body: { cadence: "weekly", pickupWeekday: 2, windowId: "am-8", bagsPerPickup: 2, addressId: "a", zip: "92660" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("off");
  });

  it("creates, pauses, and skips through the manager", async () => {
    const store = memoryManagerStore({ enabled: true });
    const created = await handleManagerAction(store, {
      action: "create_plan",
      userId,
      body: {
        id: "sub-1", cadence: "weekly", pickupWeekday: 2, windowId: "am-8",
        bagsPerPickup: 2, addressId: "a", zip: "92660",
      },
      now: new Date("2027-01-04T18:00:00Z"),
    });
    expect(created.ok).toBe(true);
    const paused = await handleManagerAction(store, {
      action: "pause", userId, body: { subscriptionId: "sub-1" },
    });
    expect(paused.ok && (paused.value as { status: string }).status).toBe("paused");
    await handleManagerAction(store, { action: "resume", userId, body: { subscriptionId: "sub-1" } });
    const skipped = await handleManagerAction(store, {
      action: "skip_next",
      userId,
      body: { subscriptionId: "sub-1" },
      now: new Date("2027-01-04T20:00:00Z"),
    });
    expect(skipped.ok).toBe(true);
  });

  it("redeems prepaid bags and refuses an overdraft", async () => {
    const store = memoryManagerStore({ enabled: true });
    const bought = await handleManagerAction(store, {
      action: "buy_bundle",
      userId,
      body: { id: "bun-1", bags: 3, idempotencyKey: "buy-1" },
    });
    expect(bought.ok).toBe(true);
    const redeem = await handleManagerAction(store, {
      action: "redeem_bundle",
      userId,
      body: { bundleId: "bun-1", bags: 2, idempotencyKey: "r1" },
    });
    expect(redeem.ok).toBe(true);
    const over = await handleManagerAction(store, {
      action: "redeem_bundle",
      userId,
      body: { bundleId: "bun-1", bags: 2, idempotencyKey: "r2" },
    });
    expect(over.ok).toBe(false);
  });
});

describe("subscriptions scheduler", () => {
  it("does nothing while the flag is off", async () => {
    const store = memorySchedulerStore({ flag: { enabled: false } });
    const result = await runScheduler(store, { fromDate: "2027-01-04" });
    expect(result.enabled).toBe(false);
    expect(result.generated).toBe(0);
  });

  it("writes occurrences once and builds B2B invoices", async () => {
    const created = createConsumerPlan({
      id: "sub-1", userId, cadence: "weekly", pickupWeekday: 2, windowId: "mid",
      bagsPerPickup: 2, addressId: "a", zip: "92660", today: "2027-01-04",
    });
    if (!created.ok) return;
    const store = memorySchedulerStore({
      flag: { enabled: true },
      subscriptions: [created.value],
      accounts: [{
        id: "acct-1", ownerUserId: userId, orgName: "Stay Co", orgType: "airbnb",
        pricingKind: "per_bag", perBagCents: 450, flatMonthlyCents: null, terms: "net15",
        stripeCustomerId: "cus_1", status: "active",
      }],
      locations: [{
        id: "loc-1", accountId: "acct-1", label: "Unit 2", line1: "2 Main", city: "Irvine",
        zip: "92618", pickupWeekday: 3, windowId: "aft", bagsPerPickup: 4, cadence: "weekly",
        anchorDate: "2027-01-06", active: true,
      }],
    });
    const first = await runScheduler(store, { fromDate: "2027-01-04", horizonDays: 14 });
    expect(first.generated).toBeGreaterThan(0);
    expect(first.invoices).toBe(1);
    const second = await runScheduler(store, { fromDate: "2027-01-04", horizonDays: 14 });
    expect(second.generated).toBe(0);
    expect(store.invoices[0]?.days_until_due).toBe(15);
  });
});
