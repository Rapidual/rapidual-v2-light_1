import { describe, expect, it } from "vitest";
import { healthcareEligibility } from "./healthcare.ts";
import { calculateProp22Period } from "./prop22.ts";
import { SEEDED_RATE_SCHEDULES } from "./rates.ts";
import { buildEarningsStatement, statementCsv, statementJson, statementMarkdown } from "./statement.ts";

describe("driver earnings statement", () => {
  const period = calculateProp22Period({
    driverId: "driver-1",
    periodStart: "2026-12-28",
    segments: [{ date: "2026-12-28", engagedMinutes: 600, engagedMiles: 100 }],
    baseEarningsCents: 20_000,
    tipsCents: 1_500,
  }, SEEDED_RATE_SCHEDULES);
  const healthcare = healthcareEligibility({ driverId: "driver-1", asOf: "2026-12-28", engagedMinutes: 600 });
  const statement = buildEarningsStatement(period, healthcare);

  it("itemizes base pay, tips, engaged time, miles, and the Prop 22 adjustment", () => {
    expect(statement.basePayCents).toBe(20_000);
    expect(statement.tipsCents).toBe(1_500);
    expect(statement.engagedMinutes).toBe(600);
    expect(statement.engagedMiles).toBe(100);
    expect(statement.prop22AdjustmentCents).toBe(3_980);
    expect(statement.totalPayCents).toBe(25_480);
  });

  it("renders JSON, Markdown, and CSV without dropping the tip exclusion note", () => {
    const json = JSON.parse(statementJson(statement)) as { prop22AdjustmentCents: number };
    expect(json.prop22AdjustmentCents).toBe(3_980);
    const markdown = statementMarkdown(statement);
    expect(markdown).toContain("Prop 22 adjustment");
    expect(markdown).toContain("Tips are paid in full and are not counted toward the Prop 22 guaranteed floor.");
    expect(markdown).toContain("Healthcare stipend progress");
    const csv = statementCsv(statement);
    expect(csv.split("\n")[0]).toContain("prop22_adjustment_cents");
    expect(csv).toContain("3980");
  });
});
