import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { supabase } from "@/lib/supabase";

/** Route pay and the guarantee. Off until the server says on for this driver. */
export const usePayOn = create<{ on: boolean }>()(persist((): { on: boolean } => ({ on: false }), { name: "rapidual.driver-pay", storage: createJSONStorage(() => AsyncStorage) }));
export const forgetDriverPay = (): void => { usePayOn.setState({ on: false }); };
export async function refreshPayOn(): Promise<boolean> {
  try {
    const { data, error, status } = await supabase.rpc("driver_pay");
    // An older server doesn't have it, and that's off. No answer at all changes nothing.
    if (!error || status === 404) usePayOn.setState({ on: !error && data === true });
  } catch {
    // No signal. Keep what we had.
  }
  return usePayOn.getState().on;
}

export interface PayDay {
  day: string; laundryCents: number; laundryStops: number; storeCents: number; storeStops: number; bundleCents: number; bundled: number; tripCents: number; trips: number;
  milesCents: number; tipCents: number; otherCents: number; minutes: number; miles: number; onlineMinutes: number; floorCents: number;
  /** The phone missed some of the drive. Ops can put it right. */
  short: boolean;
}
export interface PayPeriod { start: string; end: string; closed: boolean; minutes: number; miles: number; floorCents: number; earnedCents: number; tipCents: number; topUpCents: number }
export interface Rates { laundryStopCents: number; storeStopCents: number; bundledStoreCents: number; mileCents: number }
export interface Earnings { days: PayDay[]; period: PayPeriod; topUpsCents: number; rates: Rates | null }

type Row = Record<string, unknown>;
export const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
/** Every number has to be there. Money is never guessed, so one that's missing means the answer isn't used. */
const all = <K extends string>(r: Row, keys: Record<K, string>): Record<K, number> | null => {
  const out = {} as Record<K, number>;
  for (const [name, key] of Object.entries(keys) as [K, string][]) { const v = r[key]; if (typeof v !== "number" || !Number.isFinite(v)) return null; out[name] = v; }
  return out;
};
export function readDay(v: unknown): PayDay | null {
  if (!isRow(v) || typeof v.day !== "string") return null;
  const n = all(v, { laundryCents: "laundry_cents", laundryStops: "laundry_stops", storeCents: "store_cents", storeStops: "store_stops", bundleCents: "bundle_cents", bundled: "bundled", tripCents: "trip_cents", trips: "trips", milesCents: "miles_cents", tipCents: "tip_cents", otherCents: "other_cents", minutes: "minutes", miles: "miles", onlineMinutes: "online_minutes", floorCents: "floor_cents" });
  return n && { day: v.day, short: v.short === true, ...n };
}
export function readPeriod(v: unknown): PayPeriod | null {
  if (!isRow(v) || typeof v.start !== "string" || typeof v.end !== "string") return null;
  const n = all(v, { minutes: "minutes", miles: "miles", floorCents: "floor_cents", earnedCents: "earned_cents", tipCents: "tip_cents", topUpCents: "top_up_cents" });
  return n && { start: v.start, end: v.end, closed: v.closed === true, ...n };
}
export const readRates = (v: unknown): Rates | null => (isRow(v) ? all(v, { laundryStopCents: "laundry_stop_cents", storeStopCents: "store_stop_cents", bundledStoreCents: "bundled_store_cents", mileCents: "mile_cents" }) : null);
export function readDays(v: unknown): PayDay[] | null {
  if (!Array.isArray(v)) return null;
  const days = v.map(readDay);
  return days.every((d) => d !== null) ? days : null;
}
export function readEarnings(v: unknown): Earnings | null {
  if (!isRow(v)) return null;
  const days = readDays(v.days), period = readPeriod(v.period);
  return days && period && typeof v.top_ups_cents === "number" ? { days, period, topUpsCents: v.top_ups_cents, rates: readRates(v.rates) } : null;
}
/** Null when it didn't load. */
export async function fetchEarnings(from: string, to: string): Promise<Earnings | null> {
  try {
    const { data, error } = await supabase.rpc("my_earnings", { p_from: from, p_to: to });
    return error ? null : readEarnings(data);
  } catch {
    return null;
  }
}

export type Sum = Omit<PayDay, "day" | "short">;
const NONE: Sum = { laundryCents: 0, laundryStops: 0, storeCents: 0, storeStops: 0, bundleCents: 0, bundled: 0, tripCents: 0, trips: 0, milesCents: 0, tipCents: 0, otherCents: 0, minutes: 0, miles: 0, onlineMinutes: 0, floorCents: 0 };
export const sumDays = (days: readonly PayDay[]): Sum => days.reduce((sum, d) => { const next = { ...sum }; for (const k of Object.keys(NONE) as (keyof Sum)[]) next[k] += d[k]; return next; }, NONE);
/** Everything a day paid, tips too. A top-up isn't part of any one day. */
export const totalCents = (s: Sum): number => s.laundryCents + s.storeCents + s.bundleCents + s.tripCents + s.milesCents + s.tipCents + s.otherCents;
/** "4 hr 10 min" */
export const spell = (minutes: number): string => { const h = Math.floor(minutes / 60), m = Math.round(minutes % 60); return h === 0 ? `${m} min` : m === 0 ? `${h} hr` : `${h} hr ${m} min`; };
export const milesWord = (miles: number): string => `${miles.toLocaleString("en-US", { maximumFractionDigits: 1 })} ${miles === 1 ? "mile" : "miles"}`;
