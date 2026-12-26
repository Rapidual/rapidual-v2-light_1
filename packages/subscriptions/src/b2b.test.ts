import { describe, expect, it } from "vitest";
import { addB2BLocation, createB2BAccount } from "./b2b.ts";
import { generateOccurrences } from "./generator.ts";
import { buildB2BInvoice, monthlyUsageStatement } from "./invoices.ts";

function hotel() {
  const account = createB2BAccount({
    id: "acct-hotel",
    ownerUserId: "owner-1",
    orgName: "Bay Hotel",
    orgType: "boutique_hotel",
    pricingKind: "per_bag",
    perBagCents: 400,
    terms: "net30",
    stripeCustomerId: "cus_test_hotel",
  });
  if (!account.ok) throw new Error(account.message);
  return account.value;
}

describe("B2B commercial accounts", () => {
  it("accepts the Orange County org types and refuses an unknown ZIP", () => {
    expect(createB2BAccount({
      id: "a", ownerUserId: "o", orgName: "Glow Salon", orgType: "salon",
      pricingKind: "flat_monthly", flatMonthlyCents: 80000, terms: "net15",
    }).ok).toBe(true);
    const account = hotel();
    const bad = addB2BLocation({
      id: "loc", account, label: "LA", line1: "1 Main", city: "Los Angeles", zip: "90012",
      pickupWeekday: 2, windowId: "mid", bagsPerPickup: 4, cadence: "weekly", anchorDate: "2027-01-05",
    });
    expect(bad.ok).toBe(false);
  });

  it("invoices every location on a net-30 per-bag account", () => {
    const account = hotel();
    const a = addB2BLocation({
      id: "loc-a", account, label: "Tower A", line1: "10 Bay", city: "Newport Beach", zip: "92660",
      pickupWeekday: 2, windowId: "am-8", bagsPerPickup: 8, cadence: "weekly", anchorDate: "2027-01-05",
    });
    const b = addB2BLocation({
      id: "loc-b", account, label: "Tower B", line1: "12 Bay", city: "Newport Beach", zip: "92660",
      pickupWeekday: 4, windowId: "aft", bagsPerPickup: 5, cadence: "weekly", anchorDate: "2027-01-07",
    });
    if (!a.ok || !b.ok) throw new Error("locations");
    const occurrences = generateOccurrences({
      fromDate: "2027-01-01",
      horizonDays: 30,
      subscriptions: [],
      skips: [],
      accounts: [account],
      locations: [a.value, b.value],
    });
    const statement = monthlyUsageStatement(account, [a.value, b.value], occurrences, "2027-01-01", "2027-01-31");
    expect(statement.locations).toHaveLength(2);
    expect(statement.bags).toBeGreaterThan(0);
    const invoice = buildB2BInvoice(account, [a.value, b.value], occurrences, "2027-01-01", "2027-01-31");
    expect(invoice.days_until_due).toBe(30);
    expect(invoice.collection_method).toBe("send_invoice");
    expect(invoice.customer).toBe("cus_test_hotel");
    expect(invoice.lines).toHaveLength(2);
    expect(invoice.amount_cents).toBe(statement.bags * 400);
    expect(invoice.metadata.terms).toBe("net30");
  });

  it("bills a flat monthly tier once, split across locations", () => {
    const account = createB2BAccount({
      id: "acct-gym",
      ownerUserId: "owner-2",
      orgName: "OC Gym",
      orgType: "gym",
      pricingKind: "flat_monthly",
      flatMonthlyCents: 90000,
      terms: "net15",
    });
    if (!account.ok) return;
    const one = addB2BLocation({
      id: "g1", account: account.value, label: "Irvine", line1: "1 Spectrum", city: "Irvine", zip: "92618",
      pickupWeekday: 1, windowId: "mid", bagsPerPickup: 10, cadence: "weekly", anchorDate: "2027-01-04",
    });
    const two = addB2BLocation({
      id: "g2", account: account.value, label: "Costa Mesa", line1: "2 Harbor", city: "Costa Mesa", zip: "92627",
      pickupWeekday: 3, windowId: "mid", bagsPerPickup: 10, cadence: "weekly", anchorDate: "2027-01-06",
    });
    if (!one.ok || !two.ok) return;
    const invoice = buildB2BInvoice(account.value, [one.value, two.value], [], "2027-02-01", "2027-02-28");
    expect(invoice.days_until_due).toBe(15);
    expect(invoice.amount_cents).toBe(90000);
    expect(invoice.lines.reduce((sum, line) => sum + line.amount_cents, 0)).toBe(90000);
  });
});
