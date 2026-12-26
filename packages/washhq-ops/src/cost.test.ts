import { describe, expect, it } from "vitest";
import {
  applyCostAdjustment,
  defaultCostLines,
  defaultWashCostCents,
  energyCentsPerBag,
  formatUsdFromCents,
  laborCentsPerBag,
  ledgerTotalCents,
  waterCentsPerBag,
} from "./cost.ts";

describe("wash cost ledger", () => {
  it("prices water and energy from the published facility rates", () => {
    expect(waterCentsPerBag()).toBe(45);
    expect(energyCentsPerBag()).toBe(56);
    expect(laborCentsPerBag()).toBe(704);
  });

  it("adds a rewash cycle onto the same bag", () => {
    const once = defaultWashCostCents(0);
    const twice = defaultWashCostCents(1);
    expect(once).toBe(ledgerTotalCents(defaultCostLines(0)));
    expect(twice).toBe(once * 2);
    expect(defaultCostLines(1).some((line) => line.kind === "rewash")).toBe(true);
  });

  it("records a measured override only with a reason", () => {
    expect(applyCostAdjustment(840, -1, "meter").ok).toBe(false);
    expect(applyCostAdjustment(840, 900, "x").ok).toBe(false);
    const next = applyCostAdjustment(840, 910, "Metered dryer cycle");
    expect(next).toMatchObject({ ok: true, cents: 910 });
    if (next.ok) expect(next.line.cents).toBe(70);
  });

  it("formats cents as dollars", () => {
    expect(formatUsdFromCents(840)).toBe("$8.40");
    expect(formatUsdFromCents(-25)).toBe("-$0.25");
  });
});
