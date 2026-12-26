import { assertDay, assertPeriod, compareDays, periodEnd } from "./dates.ts";
import { assertNonNegativeInt, milesToMilli, roundHalfUp } from "./money.ts";
import { DEFAULT_JURISDICTION, ratesForDay, type RateSchedule } from "./rates.ts";

export interface EngagedSegment {
  date: string;
  engagedMinutes: number;
  engagedMiles: number;
  jurisdiction?: string;
}

export interface Prop22PeriodInput {
  driverId: string;
  periodStart: string;
  periodEnd?: string;
  segments: EngagedSegment[];
  baseEarningsCents: number;
  tipsCents: number;
  jurisdiction?: string;
}

export interface Prop22SegmentResult {
  date: string;
  engagedMinutes: number;
  engagedMilesMilli: number;
  minWageCents: number;
  mileCents: number;
  wageFloorCents: number;
  mileageCents: number;
}

export interface Prop22PeriodResult {
  driverId: string;
  periodStart: string;
  periodEnd: string;
  engagedMinutes: number;
  engagedMilesMilli: number;
  engagedMiles: number;
  baseEarningsCents: number;
  tipsCents: number;
  wageFloorCents: number;
  mileageCents: number;
  floorCents: number;
  /** Base earnings only. Tips never count toward the guaranteed floor. */
  countableEarningsCents: number;
  topUpCents: number;
  totalPayCents: number;
  segments: Prop22SegmentResult[];
}

function wageFloorCents(minutes: number, rates: ReturnType<typeof ratesForDay>): number {
  // 120% of applicable minimum wage for engaged time.
  return roundHalfUp((rates.wageNumerator * rates.minWageCents * minutes) / (rates.wageDenominator * 60));
}

function mileagePayCents(milesMilli: number, mileCents: number): number {
  return roundHalfUp((mileCents * milesMilli) / 1000);
}

export function calculateProp22Period(input: Prop22PeriodInput, schedules: RateSchedule[]): Prop22PeriodResult {
  if (!input.driverId.trim()) throw new Error("driverId is required");
  const start = assertDay(input.periodStart, "periodStart");
  const end = input.periodEnd ? assertDay(input.periodEnd, "periodEnd") : periodEnd(start);
  assertPeriod(start, end);
  const baseEarningsCents = assertNonNegativeInt(input.baseEarningsCents, "baseEarningsCents");
  const tipsCents = assertNonNegativeInt(input.tipsCents, "tipsCents");
  if (!input.segments.length) throw new Error("at least one engaged segment is required");

  const jurisdiction = input.jurisdiction ?? DEFAULT_JURISDICTION;
  const segments: Prop22SegmentResult[] = [];
  let engagedMinutes = 0;
  let engagedMilesMilli = 0;
  let wageFloor = 0;
  let mileage = 0;

  for (const segment of input.segments) {
    const date = assertDay(segment.date, "segment date");
    if (compareDays(date, start) < 0 || compareDays(date, end) > 0) {
      throw new Error(`segment ${date} is outside the pay period`);
    }
    const minutes = assertNonNegativeInt(segment.engagedMinutes, "engagedMinutes");
    const milesMilli = milesToMilli(segment.engagedMiles);
    const rates = ratesForDay(schedules, date, segment.jurisdiction ?? jurisdiction);
    const wage = wageFloorCents(minutes, rates);
    const milePay = mileagePayCents(milesMilli, rates.mileCents);
    segments.push({
      date,
      engagedMinutes: minutes,
      engagedMilesMilli: milesMilli,
      minWageCents: rates.minWageCents,
      mileCents: rates.mileCents,
      wageFloorCents: wage,
      mileageCents: milePay,
    });
    engagedMinutes += minutes;
    engagedMilesMilli += milesMilli;
    wageFloor += wage;
    mileage += milePay;
  }

  const floorCents = wageFloor + mileage;
  const countableEarningsCents = baseEarningsCents;
  const topUpCents = Math.max(0, floorCents - countableEarningsCents);

  return {
    driverId: input.driverId,
    periodStart: start,
    periodEnd: end,
    engagedMinutes,
    engagedMilesMilli,
    engagedMiles: engagedMilesMilli / 1000,
    baseEarningsCents,
    tipsCents,
    wageFloorCents: wageFloor,
    mileageCents: mileage,
    floorCents,
    countableEarningsCents,
    topUpCents,
    totalPayCents: baseEarningsCents + tipsCents + topUpCents,
    segments,
  };
}
