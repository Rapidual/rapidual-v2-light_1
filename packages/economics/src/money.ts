import type { Cents } from "./types.ts";

export function isCents(value: unknown): value is Cents {
  return typeof value === "number" && Number.isInteger(value);
}

export function nonNegCents(value: unknown): Cents | null {
  return isCents(value) && value >= 0 ? value : null;
}

export function addKnown(values: Array<Cents | null>): Cents | null {
  let total = 0;
  for (const value of values) {
    if (value == null) return null;
    total += value;
  }
  return total;
}

export function stripeFeeCents(
  chargedCents: Cents,
  feeBps: number | null,
  feeFixedCents: Cents | null,
): Cents | null {
  if (feeBps == null || feeFixedCents == null) return null;
  if (chargedCents <= 0) return 0;
  return Math.round((chargedCents * feeBps) / 10_000) + feeFixedCents;
}

export function csvEscape(value: string | number | boolean | null): string {
  if (value == null) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function pacificDate(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
  }
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(date);
}

export function addDays(day: string, days: number): string {
  const utc = Date.parse(`${day}T12:00:00Z`);
  return new Date(utc + days * 86_400_000).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T12:00:00Z`);
  const b = Date.parse(`${to}T12:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort();
}
