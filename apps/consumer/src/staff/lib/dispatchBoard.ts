import { dayLabel, relativeDayLabel } from "@rapidual/shared";
import type { StopRow } from "@rapidual/utils";

export interface DispatchDay {
  date: string;
  /** "Today · Wed, Dec 23", "Tomorrow · Thu, Dec 24", then "Mon, Dec 28". */
  title: string;
  /** "3 stops · 1 needs a driver" */
  summary: string;
  stops: StopRow[];
}

const open = (s: StopRow) => s.status !== "completed" && s.status !== "exception";

/** The stops an admin assigns, one group per day. Within a day, what needs a driver comes first, then each driver's route in order. */
export function dispatchDays(stops: readonly StopRow[], now: Date = new Date()): DispatchDay[] {
  const byDay = new Map<string, StopRow[]>();
  for (const stop of stops) byDay.set(stop.serviceDate, [...(byDay.get(stop.serviceDate) ?? []), stop]);
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, list]) => {
    const near = relativeDayLabel(date, now);
    const day = dayLabel(date, now);
    const waiting = list.filter((s) => open(s) && !s.assignedDriverId).length;
    return {
      date,
      title: near === day ? day : `${near} · ${day}`,
      summary: [`${list.length} ${list.length === 1 ? "stop" : "stops"}`, waiting > 0 ? `${waiting} ${waiting === 1 ? "needs" : "need"} a driver` : "all assigned"].join(" · "),
      stops: [...list].sort((a, b) =>
        Number(Boolean(a.assignedDriverId)) - Number(Boolean(b.assignedDriverId))
        || (a.assignedDriverId ?? "").localeCompare(b.assignedDriverId ?? "")
        || a.seq - b.seq),
    };
  });
}

/** Who or where the stop is. Never the driver, who shows on the chip. */
export const stopTitle = (stop: StopRow): string =>
  (stop.kind === "retail_store_pickup" ? stop.partner : null)?.trim() || stop.customerName.trim() || stop.address || "Stop";
