import { assertDay, compareDays } from "./dates.ts";
import { assertNonNegativeInt } from "./money.ts";

/**
 * Effective-dated Prop 22 rates. A January 1 wage or mileage change is a new
 * row. Code does not hardcode the year's numbers.
 *
 * minWageCents is the applicable local or statewide hourly minimum. Prop 22
 * uses the greater of the statewide and local rates where the trip starts.
 * mileCents is the California Treasurer / IRS-style engaged-mile rate.
 */
export interface RateSchedule {
  jurisdiction: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  minWageCents: number;
  mileCents: number;
  wageNumerator: number;
  wageDenominator: number;
  source: string;
}

export const DEFAULT_JURISDICTION = "orange_county";
export const STATE_JURISDICTION = "CA";

export function assertRateSchedule(row: RateSchedule): RateSchedule {
  if (!row.jurisdiction.trim()) throw new Error("jurisdiction is required");
  assertDay(row.effectiveFrom, "effectiveFrom");
  if (row.effectiveTo) {
    assertDay(row.effectiveTo, "effectiveTo");
    if (compareDays(row.effectiveTo, row.effectiveFrom) < 0) {
      throw new Error("effectiveTo is before effectiveFrom");
    }
  }
  assertNonNegativeInt(row.minWageCents, "minWageCents");
  assertNonNegativeInt(row.mileCents, "mileCents");
  assertNonNegativeInt(row.wageNumerator, "wageNumerator");
  assertNonNegativeInt(row.wageDenominator, "wageDenominator");
  if (row.wageDenominator === 0) throw new Error("wageDenominator must be positive");
  if (row.minWageCents === 0) throw new Error("minWageCents must be positive");
  return row;
}

function covers(row: RateSchedule, day: string): boolean {
  if (compareDays(day, row.effectiveFrom) < 0) return false;
  if (row.effectiveTo && compareDays(day, row.effectiveTo) > 0) return false;
  return true;
}

function latestCovering(rows: RateSchedule[], jurisdiction: string, day: string): RateSchedule | null {
  const hits = rows
    .filter((row) => row.jurisdiction === jurisdiction && covers(row, day))
    .sort((a, b) => compareDays(b.effectiveFrom, a.effectiveFrom));
  return hits[0] ?? null;
}

export interface ApplicableRates {
  day: string;
  jurisdiction: string;
  minWageCents: number;
  mileCents: number;
  wageNumerator: number;
  wageDenominator: number;
  wageSource: string;
  mileSource: string;
}

/**
 * Picks the rate in force on `day`. Local minimum wage wins when it is higher
 * than California's. Mileage always comes from the statewide Prop 22 row when
 * one exists, because the Treasurer publishes one statewide mile rate.
 */
export function ratesForDay(
  schedules: RateSchedule[],
  day: string,
  jurisdiction = DEFAULT_JURISDICTION,
): ApplicableRates {
  assertDay(day);
  const rows = schedules.map(assertRateSchedule);
  const local = latestCovering(rows, jurisdiction, day);
  const state = latestCovering(rows, STATE_JURISDICTION, day);
  if (!local && !state) {
    throw new Error(`no Prop 22 rate is in force on ${day} for ${jurisdiction}`);
  }
  const wage = !local ? state! : !state ? local : local.minWageCents >= state.minWageCents ? local : state;
  const miles = state ?? local!;
  return {
    day,
    jurisdiction,
    minWageCents: wage.minWageCents,
    mileCents: miles.mileCents,
    wageNumerator: wage.wageNumerator,
    wageDenominator: wage.wageDenominator,
    wageSource: wage.source,
    mileSource: miles.source,
  };
}

/** Seed rows that match the published 2026 and 2027 California figures. */
export const SEEDED_RATE_SCHEDULES: RateSchedule[] = [
  {
    jurisdiction: STATE_JURISDICTION,
    effectiveFrom: "2026-01-01",
    effectiveTo: "2026-12-31",
    minWageCents: 1690,
    mileCents: 37,
    wageNumerator: 120,
    wageDenominator: 100,
    source: "CA DIR MW-2026 $16.90; CA Treasurer Prop 22 mile rate $0.37 in 2026",
  },
  {
    jurisdiction: DEFAULT_JURISDICTION,
    effectiveFrom: "2026-01-01",
    effectiveTo: "2026-12-31",
    minWageCents: 1690,
    mileCents: 37,
    wageNumerator: 120,
    wageDenominator: 100,
    source: "Orange County follows the California statewide minimum wage in 2026 unless a city row is added",
  },
  {
    jurisdiction: STATE_JURISDICTION,
    effectiveFrom: "2027-01-01",
    effectiveTo: null,
    minWageCents: 1740,
    mileCents: 38,
    wageNumerator: 120,
    wageDenominator: 100,
    source: "CA DIR minimum wage $17.40 from 2027-01-01; CA Treasurer Prop 22 mile rate $0.38 in 2027",
  },
  {
    jurisdiction: DEFAULT_JURISDICTION,
    effectiveFrom: "2027-01-01",
    effectiveTo: null,
    minWageCents: 1740,
    mileCents: 38,
    wageNumerator: 120,
    wageDenominator: 100,
    source: "Orange County follows the California statewide minimum wage in 2027 unless a city row is added",
  },
];
