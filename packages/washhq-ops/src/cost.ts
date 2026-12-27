/**
 * Per-bag wash cost ledger.
 *
 * Water and energy rates reuse the published WashHQ facility figures in
 * packages/utils/src/sustainability.ts. Detergent and labor stay plant
 * estimates until a station records a measured amount. Totals are integer cents.
 */

import type { CostLine } from "./types.ts";

export const BAG_LB = 15;
export const HOME_LOAD_LB = 7;
export const FACILITY_WATER_GAL_PER_LB = 2;
export const HOME_LOADS_PER_BAG = BAG_LB / HOME_LOAD_LB;
export const FACILITY_KWH_PER_HOME_LOAD = 1.5;
export const ELECTRICITY_USD_PER_KWH = 0.173;
export const WATER_USD_PER_GAL = 0.015;
/** Plant detergent estimate per bag until a measured SKU cost is recorded. */
export const DETERGENT_CENTS_PER_BAG = 35;
/** Active plant minutes per bag: load, move, unload, fold. */
export const LABOR_MINUTES_PER_BAG = 25;
/** California 2026 minimum wage, cents per hour. DIR MW-2026. */
export const LABOR_CENTS_PER_HOUR = 1690;

export function dollarsToCents(usd: number): number {
  return Math.round(usd * 100);
}

export function waterCentsPerBag(): number {
  return dollarsToCents(BAG_LB * FACILITY_WATER_GAL_PER_LB * WATER_USD_PER_GAL);
}

export function energyCentsPerBag(): number {
  return dollarsToCents(HOME_LOADS_PER_BAG * FACILITY_KWH_PER_HOME_LOAD * ELECTRICITY_USD_PER_KWH);
}

export function laborCentsPerBag(): number {
  return Math.round((LABOR_MINUTES_PER_BAG / 60) * LABOR_CENTS_PER_HOUR);
}

export function defaultCostLines(rewashCount = 0): CostLine[] {
  const lines: CostLine[] = [
    { kind: "water", cents: waterCentsPerBag(), note: "Facility water, 2 gal per lb at the 15 lb cap" },
    { kind: "energy", cents: energyCentsPerBag(), note: "Facility energy, 1.5 kWh per home-load equivalent" },
    { kind: "detergent", cents: DETERGENT_CENTS_PER_BAG, note: "Detergent estimate until a measured cost is recorded" },
    { kind: "labor", cents: laborCentsPerBag(), note: "Plant labor at the 2026 California minimum wage" },
  ];
  if (rewashCount > 0) {
    const cycle = waterCentsPerBag() + energyCentsPerBag() + DETERGENT_CENTS_PER_BAG + laborCentsPerBag();
    lines.push({
      kind: "rewash",
      cents: cycle * rewashCount,
      note: rewashCount === 1 ? "One rewash cycle" : `${rewashCount} rewash cycles`,
    });
  }
  return lines;
}

export function ledgerTotalCents(lines: readonly CostLine[]): number {
  return lines.reduce((sum, line) => sum + line.cents, 0);
}

export function defaultWashCostCents(rewashCount = 0): number {
  return ledgerTotalCents(defaultCostLines(rewashCount));
}

export function applyCostAdjustment(currentCents: number, nextCents: number, note: string): {
  ok: true;
  cents: number;
  line: CostLine;
} | { ok: false; reason: string } {
  if (!Number.isInteger(nextCents) || nextCents < 0 || nextCents > 100_000) {
    return { ok: false, reason: "Wash cost must be a whole number of cents from 0 to 100000" };
  }
  const trimmed = note.trim();
  if (trimmed.length < 2 || trimmed.length > 120) {
    return { ok: false, reason: "Say why the wash cost changed, in 2 to 120 characters" };
  }
  return {
    ok: true,
    cents: nextCents,
    line: { kind: "adjustment", cents: nextCents - currentCents, note: trimmed },
  };
}

export function formatUsdFromCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}
