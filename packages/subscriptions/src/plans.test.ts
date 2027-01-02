import { describe, expect, it } from "vitest";
import { pacificInstant } from "./calendar.ts";
import { addHouseholdMember } from "./household.ts";
import {
  changePickupPreference,
  createConsumerPlan,
  pauseSubscription,
  resumeSubscription,
  skipNextPickup,
} from "./plans.ts";
import { generateOccurrences, nextConsumerPickup } from "./generator.ts";

const owner = "11111111-1111-4111-8111-111111111111";
const member = "22222222-2222-4222-8222-222222222222";

function plan(over: Partial<Parameters<typeof createConsumerPlan>[0]> = {}) {
  const created = createConsumerPlan({
    id: "sub-1",
    userId: owner,
    cadence: "weekly",
    pickupWeekday: 2,
    windowId: "am-8",
    bagsPerPickup: 2,
    addressId: "addr-1",
    zip: "92660",
    today: "2027-01-04",
    ...over,
  });
  if (!created.ok) throw new Error(created.message);
  return created.value;
}

describe("consumer plan controls", () => {
  it("creates a weekly plan on a weekday in the service area", () => {
    const row = plan();
    expect(row.status).toBe("active");
    expect(row.anchorDate).toBe("2027-01-05");
    expect(row.pickupWeekday).toBe(2);
  });

  it("allows Saturday pickups and refuses ZIPs outside Orange County", () => {
    expect(createConsumerPlan({
      id: "x", userId: owner, cadence: "weekly", pickupWeekday: 6, windowId: "am-8",
      bagsPerPickup: 1, addressId: "a", zip: "92660", today: "2027-01-04",
    }).ok).toBe(true);
    expect(createConsumerPlan({
      id: "x", userId: owner, cadence: "weekly", pickupWeekday: 2, windowId: "am-8",
      bagsPerPickup: 1, addressId: "a", zip: "90210", today: "2027-01-04",
    }).ok).toBe(false);
  });

  it("lets the owner pause and resume, and stops generation while paused", () => {
    const paused = pauseSubscription(plan(), owner);
    expect(paused.ok && paused.value.status).toBe("paused");
    if (!paused.ok) return;
    const drafts = generateOccurrences({
      fromDate: "2027-01-04",
      horizonDays: 21,
      subscriptions: [paused.value],
      skips: [],
      accounts: [],
      locations: [],
    });
    expect(drafts).toEqual([]);
    const resumed = resumeSubscription(paused.value, owner);
    expect(resumed.ok && resumed.value.status).toBe("active");
  });

  it("lets a household member skip, and refuses a skip after cutoff", () => {
    const withMember = addHouseholdMember(plan(), owner, member);
    expect(withMember.ok).toBe(true);
    if (!withMember.ok) return;
    const next = nextConsumerPickup(withMember.value, [], "2027-01-04");
    expect(next).toBe("2027-01-05");
    const before = pacificInstant("2027-01-04", 17, 0)!;
    const skipped = skipNextPickup(withMember.value, member, next!, [], before);
    expect(skipped.ok).toBe(true);
    const after = pacificInstant("2027-01-04", 18, 0)!;
    const late = skipNextPickup(withMember.value, member, next!, [], after);
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.code).toBe("cutoff");
  });

  it("refuses skip while paused", () => {
    const paused = pauseSubscription(plan(), owner);
    if (!paused.ok) return;
    const result = skipNextPickup(paused.value, owner, "2027-01-05", [], pacificInstant("2027-01-04", 12, 0)!);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("paused");
  });

  it("changes preferred weekday and window", () => {
    const changed = changePickupPreference(plan(), owner, 4, "aft", "2027-01-04");
    expect(changed.ok && changed.value.pickupWeekday).toBe(4);
    expect(changed.ok && changed.value.windowId).toBe("aft");
  });

  it("does not let a stranger pause the plan", () => {
    const result = pauseSubscription(plan(), "33333333-3333-4333-8333-333333333333");
    expect(result.ok).toBe(false);
  });
});
