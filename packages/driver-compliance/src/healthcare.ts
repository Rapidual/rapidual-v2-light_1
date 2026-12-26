import { calendarQuarter, compareDays, type CalendarQuarter } from "./dates.ts";
import { assertNonNegativeInt } from "./money.ts";

/** Prop 22 healthcare stipend tiers, based on average weekly engaged hours. */
export const HEALTHCARE_HALF_HOURS = 15;
export const HEALTHCARE_FULL_HOURS = 25;

export type HealthcareTier = "none" | "half" | "full";

export interface HealthcareWeek {
  weekStart: string;
  engagedMinutes: number;
}

export interface HealthcareEligibility {
  driverId: string;
  year: number;
  quarter: 1 | 2 | 3 | 4;
  quarterStart: string;
  quarterEnd: string;
  daysInQuarter: number;
  weeksInQuarter: number;
  engagedMinutes: number;
  engagedHours: number;
  averageWeeklyHours: number;
  tier: HealthcareTier;
  stipendPercent: 0 | 50 | 100;
  hoursToHalf: number;
  hoursToFull: number;
  summary: string;
}

function hoursFromMinutes(minutes: number): number {
  return minutes / 60;
}

export function stipendTier(averageWeeklyHours: number): HealthcareTier {
  if (averageWeeklyHours >= HEALTHCARE_FULL_HOURS) return "full";
  if (averageWeeklyHours >= HEALTHCARE_HALF_HOURS) return "half";
  return "none";
}

export function stipendPercent(tier: HealthcareTier): 0 | 50 | 100 {
  if (tier === "full") return 100;
  if (tier === "half") return 50;
  return 0;
}

/**
 * Average weekly engaged hours = total engaged hours in the calendar quarter
 * divided by (days in the quarter / 7). Tips and online-but-not-engaged time
 * are not part of this average.
 */
export function healthcareEligibility(input: {
  driverId: string;
  asOf: string;
  engagedMinutes: number;
}): HealthcareEligibility {
  if (!input.driverId.trim()) throw new Error("driverId is required");
  const quarter = calendarQuarter(input.asOf);
  const engagedMinutes = assertNonNegativeInt(input.engagedMinutes, "engagedMinutes");
  return summarizeQuarter(input.driverId, quarter, engagedMinutes);
}

export function healthcareFromWeeks(input: {
  driverId: string;
  asOf: string;
  weeks: HealthcareWeek[];
}): HealthcareEligibility {
  const quarter = calendarQuarter(input.asOf);
  let engagedMinutes = 0;
  for (const week of input.weeks) {
    if (compareDays(week.weekStart, quarter.start) < 0 || compareDays(week.weekStart, quarter.end) > 0) {
      throw new Error(`week ${week.weekStart} is outside the calendar quarter`);
    }
    engagedMinutes += assertNonNegativeInt(week.engagedMinutes, "engagedMinutes");
  }
  return summarizeQuarter(input.driverId, quarter, engagedMinutes);
}

function summarizeQuarter(driverId: string, quarter: CalendarQuarter, engagedMinutes: number): HealthcareEligibility {
  const weeksInQuarter = quarter.days / 7;
  const engagedHours = hoursFromMinutes(engagedMinutes);
  const averageWeeklyHours = engagedHours / weeksInQuarter;
  const tier = stipendTier(averageWeeklyHours);
  const percent = stipendPercent(tier);
  const halfTargetHours = HEALTHCARE_HALF_HOURS * weeksInQuarter;
  const fullTargetHours = HEALTHCARE_FULL_HOURS * weeksInQuarter;
  const hoursToHalf = Math.max(0, halfTargetHours - engagedHours);
  const hoursToFull = Math.max(0, fullTargetHours - engagedHours);
  const summary = tier === "full"
    ? `Q${quarter.quarter} ${quarter.year}: ${averageWeeklyHours.toFixed(2)} engaged hours a week. Eligible for the 100% healthcare stipend.`
    : tier === "half"
      ? `Q${quarter.quarter} ${quarter.year}: ${averageWeeklyHours.toFixed(2)} engaged hours a week. Eligible for the 50% healthcare stipend. ${hoursToFull.toFixed(2)} more engaged hours reach the 100% tier.`
      : `Q${quarter.quarter} ${quarter.year}: ${averageWeeklyHours.toFixed(2)} engaged hours a week. ${hoursToHalf.toFixed(2)} more engaged hours reach the 50% stipend tier.`;
  return {
    driverId,
    year: quarter.year,
    quarter: quarter.quarter,
    quarterStart: quarter.start,
    quarterEnd: quarter.end,
    daysInQuarter: quarter.days,
    weeksInQuarter,
    engagedMinutes,
    engagedHours,
    averageWeeklyHours,
    tier,
    stipendPercent: percent,
    hoursToHalf,
    hoursToFull,
    summary,
  };
}
