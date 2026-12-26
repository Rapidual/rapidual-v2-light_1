/** Integer-cent helpers. Prop 22 math never uses floating dollars. */

export function assertNonNegativeInt(value: number, label: string): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return value;
}

export function assertNonNegativeNumber(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a non-negative number`);
  }
  return value;
}

/** Half-up rounding to the nearest cent. */
export function roundHalfUp(value: number): number {
  if (!Number.isFinite(value)) throw new Error("cannot round a non-finite amount");
  return Math.sign(value) * Math.round(Math.abs(value));
}

export function milesToMilli(miles: number): number {
  return roundHalfUp(assertNonNegativeNumber(miles, "engaged miles") * 1000);
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function formatMiles(milliMiles: number): string {
  const miles = milliMiles / 1000;
  return miles.toFixed(3).replace(/\.?0+$/, "") || "0";
}

export function formatHours(minutes: number): string {
  const hours = minutes / 60;
  return hours.toFixed(2).replace(/\.?0+$/, "") || "0";
}
