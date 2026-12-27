import { PILOT_ZIPS } from "../../shared/src/serviceArea.ts";
import { pacificParts } from "./clock.ts";
import {
  DEFAULT_CLOSED_DATES,
  ON_DEMAND_CLOSES_MIN,
  ON_DEMAND_OPENS_MIN,
  type OnDemandWindowStatus,
  type RawAppSetting,
} from "./types.ts";

function setting(settings: RawAppSetting[], key: string): unknown {
  return settings.find((row) => row.key === key)?.value;
}

export function closedDatesFromSettings(settings: RawAppSetting[]): Array<{ date: string; name: string }> {
  const value = setting(settings, "closed_dates");
  if (!Array.isArray(value)) return [...DEFAULT_CLOSED_DATES];
  const rows = value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const date = (entry as { date?: unknown }).date;
    const name = (entry as { name?: unknown }).name;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    return [{ date, name: typeof name === "string" && name ? name : date }];
  });
  return rows.length > 0 ? rows : [...DEFAULT_CLOSED_DATES];
}

export function onDemandEnabled(settings: RawAppSetting[]): boolean {
  const value = setting(settings, "on_demand");
  if (!value || typeof value !== "object") return false;
  return (value as { enabled?: unknown }).enabled === true;
}

export function evaluateOnDemandWindow(now: Date, settings: RawAppSetting[]): OnDemandWindowStatus {
  const { date, minute } = pacificParts(now);
  const closed = closedDatesFromSettings(settings).find((row) => row.date === date) ?? null;
  const enabled = onDemandEnabled(settings);
  const inHours = minute >= ON_DEMAND_OPENS_MIN && minute < ON_DEMAND_CLOSES_MIN;
  let reason: OnDemandWindowStatus["reason"] = "open";
  if (!enabled) reason = "disabled";
  else if (closed) reason = "closed_date";
  else if (!inHours) reason = "hours";
  return {
    open: reason === "open",
    reason,
    closedFor: closed?.name ?? null,
    localDate: date,
    localMinute: minute,
    opens: "8 AM",
    closes: "8 PM",
    pilotZipCount: PILOT_ZIPS.length,
    enabled,
  };
}
