import { bpsOf } from "./money.ts";
import { jurisdictionForZip, taxBpsForZip } from "./jurisdictions.ts";
import type { NecRollup, TaxLiabilityRow } from "./types.ts";

/**
 * What the IRS asks for a 1099-NEC at, by year. $600 through 2025, and $2,000 from 2026 (instructions for Form 1099-NEC, tax year
 * 2026). It moves with inflation after that, so a later year uses the last one known. The database keeps its own: private.tax_limits.
 */
const NEC_LIMITS: readonly (readonly [year: number, cents: number])[] = [[2026, 200_000], [0, 60_000]];
export const necThresholdCents = (year: number): number => NEC_LIMITS.find(([from]) => year >= from)![1];

export interface TaxableSale {
  zip: string;
  taxableCents: number;
  taxCents: number;
  taxBps?: number | null;
}

export function expectedTaxCents(taxableCents: number, zip: string, overrideBps?: number | null): number | null {
  const bps = taxBpsForZip(zip, overrideBps);
  if (bps == null) return null;
  return bpsOf(taxableCents, bps);
}

export function salesTaxLiabilityByZip(sales: readonly TaxableSale[]): TaxLiabilityRow[] {
  const rows = new Map<string, TaxLiabilityRow>();
  for (const sale of sales) {
    const jurisdiction = jurisdictionForZip(sale.zip);
    const taxBps = sale.taxBps ?? jurisdiction?.taxBps ?? 0;
    const current = rows.get(sale.zip) ?? {
      zip: sale.zip,
      jurisdiction: jurisdiction?.jurisdiction ?? `Unknown ZIP ${sale.zip}`,
      taxBps,
      taxableCents: 0,
      taxCents: 0,
      orderCount: 0,
    };
    current.taxableCents += sale.taxableCents;
    current.taxCents += sale.taxCents;
    current.orderCount += 1;
    rows.set(sale.zip, current);
  }
  return [...rows.values()].sort((a, b) => a.zip.localeCompare(b.zip));
}

export interface DriverYearEarnings {
  driverId: string;
  year: number;
  earningsCents: number;
  tipsCents: number;
  prop22Cents: number;
  paidCents: number;
}

export function rollup1099Nec(rows: readonly DriverYearEarnings[]): NecRollup[] {
  const byDriver = new Map<string, NecRollup>();
  for (const row of rows) {
    const key = `${row.driverId}:${row.year}`;
    const current = byDriver.get(key) ?? {
      driverId: row.driverId,
      year: row.year,
      earningsCents: 0,
      tipsCents: 0,
      prop22Cents: 0,
      paidCents: 0,
      meetsThreshold: false,
    };
    current.earningsCents += row.earningsCents;
    current.tipsCents += row.tipsCents;
    current.prop22Cents += row.prop22Cents;
    current.paidCents += row.paidCents;
    current.meetsThreshold = current.paidCents >= necThresholdCents(row.year);
    byDriver.set(key, current);
  }
  return [...byDriver.values()].sort((a, b) => a.driverId.localeCompare(b.driverId) || a.year - b.year);
}

export function necThresholdCrossed(paidCents: number, year: number): boolean {
  return paidCents >= necThresholdCents(year);
}
