import { addDays, pacificCivil, pacificDate, shortDayLabel, weekdayLabel, weekdayOf } from "./dates.ts";

/** 0 is Sunday. Times are "10:00:00", from the database. A weekday that's missing is closed. */
export interface StoreDay { weekday: number; opens: string; closes: string }

const minutes = (time: string): number => {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return h * 60 + m;
};
/** "10:00:00" to "10 AM". */
export function timeLabel(time: string): string {
  const all = minutes(time);
  if (all === 1440) return "midnight";
  const h = Math.floor(all / 60), m = all % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

/**
 * Whether a store is open, and the next time that changes, in California time.
 * The same rule as store_open_at() in the database.
 */
export function storeStatus(hours: readonly StoreDay[], closedDays: readonly string[], now: Date = new Date()): { open: boolean; label: string } {
  const today = pacificDate(now);
  const civil = pacificCivil(now);
  const clock = civil.hour * 60 + civil.minute;
  for (let ahead = 0; ahead <= 14; ahead += 1) {
    const day = addDays(today, ahead);
    const at = hours.find((h) => h.weekday === weekdayOf(day));
    if (!at || closedDays.includes(day)) continue;
    if (ahead === 0) {
      if (clock >= minutes(at.opens) && clock < minutes(at.closes)) return { open: true, label: `Open until ${timeLabel(at.closes)}` };
      if (clock >= minutes(at.closes)) continue;
      return { open: false, label: `Closed. Opens at ${timeLabel(at.opens)}` };
    }
    return { open: false, label: `Closed. Opens ${ahead === 1 ? "tomorrow" : ahead < 7 ? weekdayLabel(day) : shortDayLabel(day)} at ${timeLabel(at.opens)}` };
  }
  return { open: false, label: "Closed" };
}
