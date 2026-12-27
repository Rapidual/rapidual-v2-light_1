import { useCallback, useEffect, useState } from "react";
import { useFocusEffect } from "expo-router";
import { create } from "zustand";
import { clockLabel, pacificDate, SERVICE_WEEKDAYS, weekdayName, weekdayOf } from "@rapidual/shared";
import type { Found } from "@/data/shop";
import { fetchAddresses } from "@/lib/addresses";
import { defaultSavedAddress } from "@/lib/homeAddress";
import { supabase } from "@/lib/supabase";
import { useBooking } from "@/store/booking";
import { useShopPlus } from "./plus";

type Row = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** The last moment each store can take an order that comes today, by its id. The server uses the rules checkout uses. */
export async function fetchToday(zip: string): Promise<Record<string, string> | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("shop_today", { p_zip: zip });
    // An older server doesn't have it. Then nothing is promised.
    if (error) return status === 404 ? {} : undefined;
    return Object.fromEntries((Array.isArray(data) ? (data as Row[]) : []).flatMap((r) => { const id = text(r.store_id), by = text(r.order_by); return id && by ? [[id, by]] : []; }));
  } catch {
    return undefined;
  }
}

const useTodayStore = create<{ by: Record<string, string>; at: number; zip: string | null }>(() => ({ by: {}, at: 0, zip: null }));
export const forgetToday = (): void => useTodayStore.setState({ by: {}, at: 0, zip: null });

/** The weekdays stores deliver. An older server doesn't say, and that server delivers on the laundry days. Undefined when nothing came back. */
export async function fetchDays(): Promise<readonly number[] | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("shop_days");
    if (error) return status === 404 ? SERVICE_WEEKDAYS : undefined;
    return Array.isArray(data) ? data.filter((d): d is number => typeof d === "number" && d >= 0 && d <= 6) : undefined;
  } catch {
    return undefined;
  }
}

/** Kept until the app closes. Monday to Friday until the server says more, so a weekend is never promised by mistake. */
const useDaysStore = create<{ days: readonly number[]; at: number }>(() => ({ days: SERVICE_WEEKDAYS, at: 0 }));
export const forgetDays = (): void => useDaysStore.setState({ days: SERVICE_WEEKDAYS, at: 0 });
/** The cart and its checkout both ask, so one answer does for two minutes. */
export function useShopDays(): readonly number[] {
  useFocusEffect(useCallback(() => {
    if (Date.now() - useDaysStore.getState().at < 120_000) return;
    void fetchDays().then((days) => { if (days) useDaysStore.setState({ days, at: Date.now() }); });
  }, []));
  return useDaysStore((s) => s.days);
}

export const deliversToday = (days: readonly number[], now = Date.now()): boolean => days.includes(weekdayOf(pacificDate(new Date(now))));

/** "Monday to Friday", "Monday, Wednesday and Friday". The week starts on Monday, so a weekend reads as its end. */
export function daysWords(days: readonly number[]): string {
  const week = [1, 2, 3, 4, 5, 6, 0], on = week.filter((d) => days.includes(d)), names = on.map(weekdayName);
  const first = names[0], last = names.at(-1);
  if (!first || !last) return "";
  if (on.length === 1) return first;
  const inARow = on.every((d, i) => i === 0 || week.indexOf(d) === week.indexOf(on[i - 1]!) + 1);
  return inARow && on.length > 2 ? `${first} to ${last}` : `${names.slice(0, -1).join(", ")} and ${last}`;
}

/** Every Shop screen asks. The server is asked every two minutes at most, or when the address changes. */
export function useToday(): Record<string, string> {
  const on = useShopPlus(), days = useShopDays();
  const home = useBooking((s) => s.addresses.find((a) => a.id === s.addressId)?.zip ?? null);
  useFocusEffect(useCallback(() => {
    if (!on) return;
    void (async () => {
      const zip = home ?? defaultSavedAddress((await fetchAddresses()) ?? [])?.zip ?? null;
      const was = useTodayStore.getState();
      if (!zip || (was.zip === zip && Date.now() - was.at < 120_000)) return;
      const by = await fetchToday(zip);
      if (by) useTodayStore.setState({ by, at: Date.now(), zip });
    })();
  }, [on, home]));
  const by = useTodayStore((s) => s.by);
  // A promise that runs out while they're looking comes off the screen.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const every = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(every); }, []);
  return on && deliversToday(days, now) ? Object.fromEntries(Object.entries(by).filter(([, t]) => Date.parse(t) > now)) : NONE;
}
const NONE: Record<string, string> = {};

/** "Order by 5:00 PM, get it today", or how long is left once it's close. */
export function todayWords(by: string, now = Date.now()): string {
  const left = Math.floor((Date.parse(by) - now) / 60_000);
  return left < 60 ? `Order in ${Math.max(1, left)} min, get it today` : `Order by ${clockLabel(by)}, get it today`;
}

/** A cart comes today only if every store in it can make it. The first to close sets the time. */
export function cartToday(storeIds: readonly string[], today: Record<string, string>): string | null {
  const times = storeIds.map((id) => today[id]);
  if (times.length === 0 || times.some((t) => !t)) return null;
  return (times as string[]).reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));
}

/** In stock at open stores nearby. Undefined when it didn't load. */
export async function fetchFinds(near: { lat: number; lng: number } | null): Promise<Found[] | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("shop_finds", { p_lat: near?.lat ?? null, p_lng: near?.lng ?? null });
    if (error) return status === 404 ? [] : undefined;
    return (Array.isArray(data) ? (data as Row[]) : []).flatMap((r) => {
      const id = text(r.id), storeId = text(r.store_id), name = text(r.name), price = r.price_cents, image = text(r.image_url);
      return id && storeId && name && typeof price === "number" && price > 0
        ? [{ id, storeId, storeName: text(r.store_name) ?? "", name, priceCents: price, imageUrl: image?.startsWith("https://") ? image : null, inStock: true }] : [];
    });
  } catch {
    return undefined;
  }
}

/** Tells stores what nobody has. Words only, once they've stopped typing. A failure costs nothing. */
export function useNoteSearch(term: string, found: number | null): void {
  const on = useShopPlus();
  const typed = term.trim();
  useEffect(() => {
    if (!on || found === null || typed.length < 3) return;
    const wait = setTimeout(() => { void Promise.resolve(supabase.rpc("note_search", { p_term: typed, p_found: found })).catch(() => undefined); }, 1500);
    return () => clearTimeout(wait);
  }, [on, typed, found]);
}
