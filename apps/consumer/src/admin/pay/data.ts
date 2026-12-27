import { hand, toCsv } from "@/admin/sameday/export";
import { OFFLINE } from "@/admin/sameday/data";
import { supabase } from "@/lib/supabase";
import { isRow, readDays, readPeriod, readRates, sumDays, type PayDay, type PayPeriod, type Rates } from "@/staff/data/driverPay";

export interface OpsRates extends Rates { from: string; minWageCents: number | null }
export interface DriverPeriod extends PayPeriod { driverId: string; name: string; on: boolean; days: PayDay[] }
export interface PayBoard { enabled: boolean; today: string; rates: OpsRates | null; next: OpsRates | null; law: { wageCents: number; mileCents: number }; bundled: number; start: string; first: string; drivers: DriverPeriod[] }

const opsRates = (v: unknown): OpsRates | null => { const r = readRates(v); return r && isRow(v) && typeof v.effective_from === "string" ? { ...r, from: v.effective_from, minWageCents: typeof v.min_wage_cents === "number" ? v.min_wage_cents : null } : null; };
export function readBoard(v: unknown): PayBoard | null {
  if (!isRow(v) || !isRow(v.law) || !Array.isArray(v.drivers) || typeof v.today !== "string" || typeof v.start !== "string" || typeof v.first !== "string" || typeof v.law.wage_cents !== "number" || typeof v.law.mile_cents !== "number" || typeof v.bundled !== "number") return null;
  const drivers = v.drivers.map((d): DriverPeriod | null => { const p = readPeriod(d), days = isRow(d) ? readDays(d.days) : null; return p && days && isRow(d) && typeof d.driver_id === "string" && typeof d.name === "string" ? { ...p, driverId: d.driver_id, name: d.name, on: d.on === true, days } : null; });
  // One driver whose pay can't be read means the list isn't the payroll.
  if (!drivers.every((d) => d !== null)) return null;
  return { enabled: v.enabled === true, today: v.today, rates: opsRates(v.rates), next: opsRates(v.next), law: { wageCents: v.law.wage_cents, mileCents: v.law.mile_cents }, bundled: v.bundled, start: v.start, first: v.first, drivers };
}
/** Null when it didn't load. "old" when the server doesn't have it yet. */
export async function fetchBoard(start: string | null): Promise<PayBoard | "old" | null> {
  try {
    const { data, error, status } = await supabase.rpc("driver_pay_board", start ? { p_start: start } : {});
    return error ? (status === 404 ? "old" : null) : readBoard(data);
  } catch {
    return null;
  }
}
const said = (error: { message: string; hint?: string } | null): string | null => (!error ? null : error.hint === "said" ? error.message : "That didn't save. Try again.");
export async function saveRates(from: string, r: Rates): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("save_pay_rates", { p_from: from, p_rates: { laundry_stop_cents: r.laundryStopCents, store_stop_cents: r.storeStopCents, bundled_store_cents: r.bundledStoreCents, mile_cents: r.mileCents } });
    return said(error);
  } catch {
    return OFFLINE;
  }
}
export async function fixMiles(driverId: string, day: string, miles: number, reason: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("fix_driver_miles", { p_driver: driverId, p_day: day, p_miles: miles, p_reason: reason });
    return said(error);
  } catch {
    return OFFLINE;
  }
}

/** One row for each driver: what payroll needs, and what shows the guarantee was kept. */
export const payrollRows = (b: PayBoard) => b.drivers.map((d) => { const s = sumDays(d.days); return {
  driver: d.name, driver_id: d.driverId, period_start: d.start, period_end: d.end, final: d.closed,
  laundry_pay_cents: s.laundryCents, laundry_stops: s.laundryStops, store_pay_cents: s.storeCents, store_stops: s.storeStops, bundled_store_pay_cents: s.bundleCents, bundled_stores: s.bundled,
  pick_up_now_pay_cents: s.tripCents, mile_pay_cents: s.milesCents, pay_without_tips_cents: d.earnedCents,
  engaged_minutes: d.minutes, engaged_miles: d.miles, prop22_guarantee_cents: d.floorCents, prop22_top_up_cents: d.topUpCents, tips_cents: s.tipCents, cancel_fees_cents: s.otherCents,
  total_cents: d.earnedCents + d.topUpCents + s.tipCents + s.otherCents, online_minutes: s.onlineMinutes }; });
export const dayRows = (b: PayBoard) => b.drivers.flatMap((d) => [...d.days].reverse().map((x) => ({
  driver: d.name, driver_id: d.driverId, day: x.day, laundry_pay_cents: x.laundryCents, laundry_stops: x.laundryStops, store_pay_cents: x.storeCents, store_stops: x.storeStops, bundled_store_pay_cents: x.bundleCents, bundled_stores: x.bundled,
  pick_up_now_pay_cents: x.tripCents, mile_pay_cents: x.milesCents, engaged_minutes: x.minutes, engaged_miles: x.miles, prop22_guarantee_cents: x.floorCents, tips_cents: x.tipCents, cancel_fees_cents: x.otherCents, online_minutes: x.onlineMinutes, miles_need_a_look: x.short })));
/** Null when the file was handed over. */
export async function exportPayroll(b: PayBoard, kind: "payroll" | "days"): Promise<string | null> {
  const rows = kind === "payroll" ? payrollRows(b) : dayRows(b);
  if (rows.length === 0) return "Nobody drove in these two weeks.";
  try {
    // A file made before the 14 days are over says so in its name, so it isn't paid from by mistake.
    await hand(`driver-${kind}-${b.start}${b.drivers.every((d) => d.closed) ? "" : "-so-far"}.csv`, toCsv(rows));
    return null;
  } catch {
    return "The file didn't open. Try again.";
  }
}
/** "4", "4.5", or "$4.50", as cents. Null when it isn't an amount. */
export function centsTyped(typed: string): number | null {
  const m = /^\$?(\d{1,3})(?:\.(\d{1,2}))?$/.exec(typed.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
}
