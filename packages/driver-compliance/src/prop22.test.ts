import { describe, expect, it } from "vitest";
import { calculateProp22Period } from "./prop22.ts";
import { SEEDED_RATE_SCHEDULES, ratesForDay, type RateSchedule } from "./rates.ts";

const DRIVER = "driver-1";

describe("Prop 22 earnings floor", () => {
  it("matches the published 2026 engaged-time example", () => {
    const result = calculateProp22Period({
      driverId: DRIVER,
      periodStart: "2026-12-28",
      segments: [{ date: "2026-12-28", engagedMinutes: 10 * 60, engagedMiles: 100 }],
      baseEarningsCents: 30_000,
      tipsCents: 4_000,
    }, SEEDED_RATE_SCHEDULES);
    expect(result.wageFloorCents).toBe(20_280);
    expect(result.mileageCents).toBe(3_700);
    expect(result.floorCents).toBe(23_980);
    expect(result.topUpCents).toBe(0);
    expect(result.countableEarningsCents).toBe(30_000);
    expect(result.totalPayCents).toBe(34_000);
  });

  it("pays a top-up when base earnings sit under the floor", () => {
    const result = calculateProp22Period({
      driverId: DRIVER,
      periodStart: "2026-12-28",
      segments: [{ date: "2026-12-28", engagedMinutes: 10 * 60, engagedMiles: 100 }],
      baseEarningsCents: 20_000,
      tipsCents: 0,
    }, SEEDED_RATE_SCHEDULES);
    expect(result.floorCents).toBe(23_980);
    expect(result.topUpCents).toBe(3_980);
    expect(result.totalPayCents).toBe(23_980);
  });

  it("excludes tips from the guaranteed floor", () => {
    const withoutTips = calculateProp22Period({
      driverId: DRIVER,
      periodStart: "2026-12-28",
      segments: [{ date: "2026-12-28", engagedMinutes: 10 * 60, engagedMiles: 100 }],
      baseEarningsCents: 20_000,
      tipsCents: 0,
    }, SEEDED_RATE_SCHEDULES);
    const withTips = calculateProp22Period({
      driverId: DRIVER,
      periodStart: "2026-12-28",
      segments: [{ date: "2026-12-28", engagedMinutes: 10 * 60, engagedMiles: 100 }],
      baseEarningsCents: 20_000,
      tipsCents: 10_000,
    }, SEEDED_RATE_SCHEDULES);
    expect(withTips.topUpCents).toBe(withoutTips.topUpCents);
    expect(withTips.topUpCents).toBe(3_980);
    expect(withTips.totalPayCents).toBe(33_980);
    expect(withTips.countableEarningsCents).toBe(20_000);
  });

  it("uses the 2027 wage and mile rate on and after the new year", () => {
    const rates = ratesForDay(SEEDED_RATE_SCHEDULES, "2027-01-04");
    expect(rates.minWageCents).toBe(1740);
    expect(rates.mileCents).toBe(38);
    const result = calculateProp22Period({
      driverId: DRIVER,
      periodStart: "2027-01-04",
      segments: [{ date: "2027-01-04", engagedMinutes: 10 * 60, engagedMiles: 100 }],
      baseEarningsCents: 0,
      tipsCents: 0,
    }, SEEDED_RATE_SCHEDULES);
    expect(result.floorCents).toBe(Math.round(1.2 * 1740 * 10 + 38 * 100));
    expect(result.topUpCents).toBe(result.floorCents);
  });

  it("applies each day's rate when a period crosses a January 1 change", () => {
    const result = calculateProp22Period({
      driverId: DRIVER,
      periodStart: "2026-12-28",
      segments: [
        { date: "2026-12-28", engagedMinutes: 60, engagedMiles: 10 },
        { date: "2027-01-04", engagedMinutes: 60, engagedMiles: 10 },
      ],
      baseEarningsCents: 0,
      tipsCents: 0,
    }, SEEDED_RATE_SCHEDULES);
    const day2026 = Math.round(1.2 * 1690 * 1 + 37 * 10);
    const day2027 = Math.round(1.2 * 1740 * 1 + 38 * 10);
    expect(result.segments[0]?.minWageCents).toBe(1690);
    expect(result.segments[1]?.minWageCents).toBe(1740);
    expect(result.floorCents).toBe(day2026 + day2027);
  });

  it("uses a higher local minimum wage when a city row is in force", () => {
    const schedules: RateSchedule[] = [
      ...SEEDED_RATE_SCHEDULES,
      {
        jurisdiction: "irvine",
        effectiveFrom: "2026-07-01",
        effectiveTo: "2026-12-31",
        minWageCents: 1800,
        mileCents: 37,
        wageNumerator: 120,
        wageDenominator: 100,
        source: "fixture city minimum above the statewide rate",
      },
    ];
    const result = calculateProp22Period({
      driverId: DRIVER,
      periodStart: "2026-12-28",
      jurisdiction: "irvine",
      segments: [{ date: "2026-12-28", engagedMinutes: 60, engagedMiles: 0 }],
      baseEarningsCents: 0,
      tipsCents: 0,
    }, schedules);
    expect(result.wageFloorCents).toBe(Math.round(1.2 * 1800));
    expect(result.segments[0]?.mileCents).toBe(37);
  });

  it("refuses a segment outside the 14-day period", () => {
    expect(() => calculateProp22Period({
      driverId: DRIVER,
      periodStart: "2026-12-28",
      segments: [{ date: "2027-01-11", engagedMinutes: 10, engagedMiles: 1 }],
      baseEarningsCents: 0,
      tipsCents: 0,
    }, SEEDED_RATE_SCHEDULES)).toThrow(/outside the pay period/);
  });
});
