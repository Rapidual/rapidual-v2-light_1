import { PACIFIC } from "./types.ts";

export function pacificParts(at: Date): { date: string; minute: number; weekday: number } {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(at)) {
    parts[part.type] = part.value;
  }
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = Number(parts.hour) % 24;
  const minute = hour * 60 + Number(parts.minute);
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { date, minute, weekday: weekdayMap[parts.weekday ?? ""] ?? 0 };
}

export function hoursBetween(fromIso: string, to: Date): number | null {
  const from = new Date(fromIso);
  if (Number.isNaN(from.getTime())) return null;
  return (to.getTime() - from.getTime()) / 3_600_000;
}

export function addHoursIso(iso: string, hours: number): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return new Date(at.getTime() + hours * 3_600_000).toISOString();
}
