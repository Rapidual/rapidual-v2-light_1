/** Civil dates in YYYY-MM-DD. Prop 22 periods and quarters use Orange County days. */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function assertDay(value: string, label = "date"): string {
  const match = DAY.exec(value);
  if (!match) throw new Error(`${label} must be YYYY-MM-DD`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error(`${label} is not a real calendar day`);
  }
  return value;
}

export function addDays(day: string, days: number): string {
  assertDay(day);
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const next = new Date(Date.UTC(year, month - 1, date + days));
  return next.toISOString().slice(0, 10);
}

export function daysBetween(start: string, end: string): number {
  assertDay(start, "start");
  assertDay(end, "end");
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function compareDays(a: string, b: string): number {
  return assertDay(a).localeCompare(assertDay(b));
}

export function eachDay(start: string, end: string): string[] {
  if (compareDays(end, start) < 0) throw new Error("end is before start");
  const days: string[] = [];
  for (let day = start; compareDays(day, end) <= 0; day = addDays(day, 1)) days.push(day);
  return days;
}

/** A Prop 22 earnings period is 14 inclusive days. */
export const PROP22_PERIOD_DAYS = 14;

export function periodEnd(periodStart: string): string {
  return addDays(assertDay(periodStart, "period start"), PROP22_PERIOD_DAYS - 1);
}

export function assertPeriod(periodStart: string, periodEndDay: string): void {
  if (periodEnd(periodStart) !== assertDay(periodEndDay, "period end")) {
    throw new Error("a Prop 22 period covers 14 inclusive days");
  }
}

export interface CalendarQuarter {
  year: number;
  quarter: 1 | 2 | 3 | 4;
  start: string;
  end: string;
  days: number;
}

export function calendarQuarter(day: string): CalendarQuarter {
  assertDay(day);
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const quarter = (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
  const startMonth = (quarter - 1) * 3 + 1;
  const start = `${year}-${String(startMonth).padStart(2, "0")}-01`;
  const end = quarter === 4
    ? `${year}-12-31`
    : addDays(`${year}-${String(startMonth + 3).padStart(2, "0")}-01`, -1);
  return { year, quarter, start, end, days: daysBetween(start, end) + 1 };
}
