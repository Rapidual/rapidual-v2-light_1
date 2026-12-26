import { describe, expect, it } from "vitest";
import { addB2BLocation, createB2BAccount } from "./b2b.ts";
import { createConsumerPlan, pauseSubscription } from "./plans.ts";
import { generateOccurrences } from "./generator.ts";
import type { LaundrySubscription } from "./types.ts";

function weeklyTuesday(): LaundrySubscription {
  const created = createConsumerPlan({
    id: "sub-tue",
    userId: "user-1",
    cadence: "weekly",
    pickupWeekday: 2,
    windowId: "mid",
    bagsPerPickup: 2,
    addressId: "addr-1",
    zip: "92618",
    today: "2026-12-21",
  });
  if (!created.ok) throw new Error(created.message);
  return created.value;
}

describe("recurring pickup generator", () => {
  it("emits weekly Tuesday drafts and is idempotent", () => {
    const first = generateOccurrences({
      fromDate: "2026-12-21",
      horizonDays: 21,
      subscriptions: [weeklyTuesday()],
      skips: [],
      accounts: [],
      locations: [],
    });
    expect(first.map((row) => row.pickupOn)).toEqual(["2026-12-22", "2026-12-29", "2027-01-05"]);
    const second = generateOccurrences({
      fromDate: "2026-12-21",
      horizonDays: 21,
      subscriptions: [weeklyTuesday()],
      skips: [],
      accounts: [],
      locations: [],
      existing: first,
    });
    expect(second).toHaveLength(first.length);
    expect(new Set(second.map((row) => row.idempotencyKey)).size).toBe(first.length);
  });

  it("rolls Christmas Day and New Year's Day off the calendar", () => {
    const friday = createConsumerPlan({
      id: "sub-fri",
      userId: "user-1",
      cadence: "weekly",
      pickupWeekday: 5,
      windowId: "aft",
      bagsPerPickup: 1,
      addressId: "addr-1",
      zip: "92660",
      today: "2026-12-21",
    });
    if (!friday.ok) return;
    const rows = generateOccurrences({
      fromDate: "2026-12-21",
      horizonDays: 21,
      subscriptions: [friday.value],
      skips: [],
      accounts: [],
      locations: [],
    });
    expect(rows.map((row) => row.pickupOn)).toEqual(["2026-12-28", "2027-01-04", "2027-01-08"]);
    expect(rows.every((row) => row.pickupOn !== "2026-12-25" && row.pickupOn !== "2027-01-01")).toBe(true);
    expect(rows[0]?.returnOn).toBe("2026-12-29");
    expect(rows.find((row) => row.pickupOn === "2027-01-08")?.returnOn).toBe("2027-01-11");
  });

  it("honors skips and pauses", () => {
    const sub = weeklyTuesday();
    const skipped = generateOccurrences({
      fromDate: "2026-12-21",
      horizonDays: 14,
      subscriptions: [sub],
      skips: [{ subscriptionId: sub.id, pickupOn: "2026-12-22" }],
      accounts: [],
      locations: [],
    });
    expect(skipped.map((row) => row.pickupOn)).toEqual(["2026-12-29"]);

    const paused = pauseSubscription(sub, sub.userId, "2027-01-05");
    if (!paused.ok) return;
    const duringPause = generateOccurrences({
      fromDate: "2026-12-21",
      horizonDays: 21,
      subscriptions: [paused.value],
      skips: [],
      accounts: [],
      locations: [],
    });
    expect(duringPause.map((row) => row.pickupOn)).toEqual(["2027-01-05"]);
  });

  it("keeps bi-weekly parity from the anchor date", () => {
    const created = createConsumerPlan({
      id: "sub-bi",
      userId: "user-1",
      cadence: "biweekly",
      pickupWeekday: 3,
      windowId: "am-8",
      bagsPerPickup: 3,
      addressId: "addr-1",
      zip: "92627",
      today: "2027-01-04",
    });
    if (!created.ok) return;
    const rows = generateOccurrences({
      fromDate: "2027-01-04",
      horizonDays: 35,
      subscriptions: [created.value],
      skips: [],
      accounts: [],
      locations: [],
    });
    expect(rows.map((row) => row.pickupOn)).toEqual(["2027-01-06", "2027-01-20", "2027-02-03"]);
  });

  it("generates B2B location drafts for an active commercial account", () => {
    const account = createB2BAccount({
      id: "acct-1",
      ownerUserId: "owner-1",
      orgName: "Harbor Stay",
      orgType: "airbnb",
      pricingKind: "per_bag",
      perBagCents: 450,
      terms: "net15",
    });
    if (!account.ok) return;
    const location = addB2BLocation({
      id: "loc-1",
      account: account.value,
      label: "Lido unit",
      line1: "100 Main",
      city: "Newport Beach",
      zip: "92663",
      pickupWeekday: 1,
      windowId: "am-8",
      bagsPerPickup: 6,
      cadence: "weekly",
      anchorDate: "2027-01-04",
    });
    if (!location.ok) return;
    const rows = generateOccurrences({
      fromDate: "2027-01-04",
      horizonDays: 13,
      subscriptions: [],
      skips: [],
      accounts: [account.value],
      locations: [location.value],
    });
    expect(rows.map((row) => row.pickupOn)).toEqual(["2027-01-04", "2027-01-11"]);
    expect(rows[0]?.source).toBe("b2b");
  });
});
