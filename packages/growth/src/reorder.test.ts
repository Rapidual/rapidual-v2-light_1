import { describe, expect, it } from "vitest";
import type { Address } from "@rapidual/shared";
import { bagSubtotalCents, bagTierCents, buildReorderDraft } from "./reorder.ts";

const address: Address = {
  id: "addr-1",
  label: "Home",
  line1: "1 Demand St",
  city: "Newport Beach",
  state: "CA",
  zip: "92660",
  lat: 33.62,
  lng: -117.87,
};

const lastOrder = {
  id: "ord-1",
  stage: "delivered",
  paid: true,
  bagCount: 3,
  addressId: "addr-1",
  preferences: { detergent: "eco" as const, fold: "hang_dry" as const, waterTemp: "warm" as const, starchShirts: true, separateDelicates: false },
};

const wedMorning = new Date("2026-12-23T18:00:00.000Z");
const satMorning = new Date("2026-12-26T18:00:00.000Z");

describe("bag ladder", () => {
  it("prices 1 through 5+ bags at $7 / $6.50 / $6 / $5.50 / $5", () => {
    expect([1, 2, 3, 4, 5, 6].map(bagTierCents)).toEqual([700, 650, 600, 550, 500, 500]);
    expect(bagSubtotalCents(1)).toBe(700);
    expect(bagSubtotalCents(2)).toBe(1300);
    expect(bagSubtotalCents(3)).toBe(1800);
    expect(bagSubtotalCents(5)).toBe(2500);
    expect(bagSubtotalCents(6)).toBe(3000);
  });
});

describe("one-tap reorder", () => {
  it("builds a checkout draft from the last completed order", () => {
    const result = buildReorderDraft({ lastOrder, address, now: wedMorning, mode: "scheduled" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.bagCount).toBe(3);
    expect(result.draft.perBagCents).toBe(600);
    expect(result.draft.subtotalCents).toBe(1800);
    expect(result.draft.address.line1).toBe("1 Demand St");
    expect(result.draft.preferences.detergent).toBe("eco");
    expect(result.draft.preferences.starchShirts).toBe(true);
    expect(result.draft.checkoutReady).toBe(true);
  });

  it("keeps the draft but blocks checkout outside scheduled hours", () => {
    const result = buildReorderDraft({ lastOrder, address, now: satMorning, mode: "scheduled" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.checkoutReady).toBe(false);
    expect(result.draft.hours.reason).toBe("Scheduled pickups are Monday to Friday.");
  });

  it("allows on-demand reorder on Saturday morning", () => {
    const result = buildReorderDraft({ lastOrder, address, now: satMorning, mode: "on_demand" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.checkoutReady).toBe(true);
  });

  it("refuses when there is no completed order", () => {
    expect(buildReorderDraft({ lastOrder: null, address, now: wedMorning }).ok).toBe(false);
    expect(buildReorderDraft({ lastOrder: { ...lastOrder, stage: "washing" }, address, now: wedMorning }).ok).toBe(false);
    expect(buildReorderDraft({ lastOrder: { ...lastOrder, paid: false }, address, now: wedMorning }).ok).toBe(false);
  });

  it("refuses a missing saved address", () => {
    const result = buildReorderDraft({ lastOrder, address: null, now: wedMorning });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("no_address");
  });
});
