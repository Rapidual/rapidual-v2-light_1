import { useCallback, useEffect, useState } from "react";
import { useFocusEffect } from "expo-router";
import { create } from "zustand";
import { clockLabel, isServiceWeekday, pacificDate, weekdayOf } from "@rapidual/shared";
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

/** Stores' orders go out Monday to Friday. The server's list doesn't check the weekday, and checkout does, so a Saturday promised a delivery and then refused it. */
export const deliversToday = (now = Date.now()): boolean => isServiceWeekday(weekdayOf(pacificDate(new Date(now))));

/** Every Shop screen asks. The server is asked every two minutes at most, or when the address changes. */
export function useToday(): Record<string, string> {
  const on = useShopPlus();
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
  return on && deliversToday(now) ? Object.fromEntries(Object.entries(by).filter(([, t]) => Date.parse(t) > now)) : NONE;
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
