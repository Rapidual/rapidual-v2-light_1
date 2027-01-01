import type { HealthcareEligibility } from "./healthcare.ts";
import { formatCents, formatHours, formatMiles } from "./money.ts";
import type { Prop22PeriodResult } from "./prop22.ts";

export interface EarningsStatement {
  driverId: string;
  periodStart: string;
  periodEnd: string;
  basePayCents: number;
  tipsCents: number;
  engagedMinutes: number;
  engagedMiles: number;
  wageFloorCents: number;
  mileageCents: number;
  prop22FloorCents: number;
  prop22AdjustmentCents: number;
  totalPayCents: number;
  healthcare: HealthcareEligibility | null;
}

export function buildEarningsStatement(
  period: Prop22PeriodResult,
  healthcare: HealthcareEligibility | null = null,
): EarningsStatement {
  return {
    driverId: period.driverId,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    basePayCents: period.baseEarningsCents,
    tipsCents: period.tipsCents,
    engagedMinutes: period.engagedMinutes,
    engagedMiles: period.engagedMiles,
    wageFloorCents: period.wageFloorCents,
    mileageCents: period.mileageCents,
    prop22FloorCents: period.floorCents,
    prop22AdjustmentCents: period.topUpCents,
    totalPayCents: period.totalPayCents,
    healthcare,
  };
}

export function statementJson(statement: EarningsStatement): string {
  return `${JSON.stringify(statement, null, 2)}\n`;
}

export function statementMarkdown(statement: EarningsStatement): string {
  const lines = [
    `# Driver earnings statement`,
    ``,
    `Driver: ${statement.driverId}`,
    `Period: ${statement.periodStart} to ${statement.periodEnd}`,
    ``,
    `| Item | Amount |`,
    `| --- | --- |`,
    `| Base pay | ${formatCents(statement.basePayCents)} |`,
    `| Tips | ${formatCents(statement.tipsCents)} |`,
    `| Engaged time | ${formatHours(statement.engagedMinutes)} hours |`,
    `| Engaged miles | ${formatMiles(Math.round(statement.engagedMiles * 1000))} |`,
    `| Prop 22 wage floor | ${formatCents(statement.wageFloorCents)} |`,
    `| Engaged-mile reimbursement | ${formatCents(statement.mileageCents)} |`,
    `| Prop 22 guaranteed floor | ${formatCents(statement.prop22FloorCents)} |`,
    `| Prop 22 adjustment | ${formatCents(statement.prop22AdjustmentCents)} |`,
    `| Total pay | ${formatCents(statement.totalPayCents)} |`,
    ``,
    `Tips are paid in full and are not counted toward the Prop 22 guaranteed floor.`,
  ];
  if (statement.healthcare) {
    lines.push(``, `## Healthcare stipend progress`, ``, statement.healthcare.summary);
  }
  return `${lines.join("\n")}\n`;
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function statementCsv(statement: EarningsStatement): string {
  const header = [
    "driver_id",
    "period_start",
    "period_end",
    "base_pay_cents",
    "tips_cents",
    "engaged_minutes",
    "engaged_miles",
    "wage_floor_cents",
    "mileage_cents",
    "prop22_floor_cents",
    "prop22_adjustment_cents",
    "total_pay_cents",
    "healthcare_tier",
    "healthcare_average_weekly_hours",
  ];
  const row = [
    statement.driverId,
    statement.periodStart,
    statement.periodEnd,
    statement.basePayCents,
    statement.tipsCents,
    statement.engagedMinutes,
    statement.engagedMiles,
    statement.wageFloorCents,
    statement.mileageCents,
    statement.prop22FloorCents,
    statement.prop22AdjustmentCents,
    statement.totalPayCents,
    statement.healthcare?.tier ?? "",
    statement.healthcare ? statement.healthcare.averageWeeklyHours.toFixed(2) : "",
  ];
  return `${header.map(csvCell).join(",")}\n${row.map(csvCell).join(",")}\n`;
}
