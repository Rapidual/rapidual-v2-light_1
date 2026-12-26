import { type BagFit } from "./schema.ts";

export interface ParcelSize {
  weightGrams: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
}

const longest = (size: ParcelSize): number | null => {
  const sides = [size.lengthMm, size.widthMm, size.heightMm].filter((n): n is number => n != null && n > 0);
  return sides.length === 0 ? null : Math.max(...sides);
};

/**
 * Driver bag-fit for same-day capacity. Laundry bags share the van, so a
 * retail item is classed by weight first and the longest side second.
 * Missing measurements fall back to weight, then to medium.
 */
export function bagFitOf(size: ParcelSize): BagFit {
  const grams = size.weightGrams;
  const side = longest(size);
  if ((grams != null && grams > 15_000) || (side != null && side > 700)) return "oversized";
  if ((grams != null && grams > 7_000) || (side != null && side > 550)) return "large";
  if ((grams != null && grams > 2_000) || (side != null && side > 400)) return "medium";
  if ((grams != null && grams > 450) || (side != null && side > 320)) return "small";
  if (grams != null || side != null) return "envelope";
  return "medium";
}

/** Shopify stores weight in grams on the variant. */
export function gramsFromShopify(grams: unknown, weight: unknown, unit: unknown): number | null {
  if (typeof grams === "number" && Number.isFinite(grams) && grams >= 0) return Math.round(grams);
  const value = typeof weight === "number" ? weight : typeof weight === "string" ? Number(weight) : NaN;
  if (!Number.isFinite(value) || value < 0) return null;
  const u = typeof unit === "string" ? unit.toLowerCase() : "g";
  if (u === "kg" || u === "kilogram" || u === "kilograms") return Math.round(value * 1000);
  if (u === "lb" || u === "lbs" || u === "pound" || u === "pounds") return Math.round(value * 453.59237);
  if (u === "oz" || u === "ounce" || u === "ounces") return Math.round(value * 28.349523125);
  return Math.round(value);
}

const UNIT_MM: Record<string, number> = {
  mm: 1, millimeter: 1, millimeters: 1,
  cm: 10, centimeter: 10, centimeters: 10,
  m: 1000, meter: 1000, meters: 1000,
  in: 25.4, inch: 25.4, inches: 25.4,
  ft: 304.8, foot: 304.8, feet: 304.8,
};

export function toMillimeters(value: unknown, unit: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const key = typeof unit === "string" ? unit.toLowerCase() : "cm";
  const factor = UNIT_MM[key];
  if (!factor) return null;
  return Math.round(n * factor);
}
