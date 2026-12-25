import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { supabase } from "@/lib/supabase";

/** Favorites, swaps, buying again, and tracking. Off until the server says on. */
type Row = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const point = (v: unknown): { lat: number; lng: number } | null => {
  const r = (typeof v === "object" && v !== null ? v : {}) as Row, lat = num(r.lat), lng = num(r.lng);
  return lat !== null && lng !== null ? { lat, lng } : null;
};

const usePlus = create<{ on: boolean }>()(persist((): { on: boolean } => ({ on: false }), { name: "rapidual.shop-plus", storage: createJSONStorage(() => AsyncStorage) }));
/** Kept on the phone, so a slow answer doesn't make hearts blink in. */
export function useShopPlus(): boolean {
  useEffect(() => {
    void (async () => {
      try {
        const { data, error, status } = await supabase.rpc("shop_plus");
        // An older server doesn't have it, and that's off. No answer at all changes nothing.
        const on = error ? (status === 404 ? false : null) : data === true;
        if (on !== null && usePlus.getState().on !== on) usePlus.setState({ on });
      } catch {
        // No signal. Keep what we had.
      }
    })();
  }, []);
  return usePlus((s) => s.on);
}

// ── Favorites ──
interface Favorites {
  status: "idle" | "ready";
  stores: string[];
  products: string[];
  load: () => Promise<void>;
  /** Null when it saved, or what to say. The heart moves right away, and moves back if it didn't save. */
  set: (kind: "store" | "product", id: string, on: boolean) => Promise<string | null>;
  forget: () => void;
}
const listOf = (kind: "store" | "product") => (kind === "store" ? "stores" : "products");
export const useFavorites = create<Favorites>((set, get) => ({
  status: "idle",
  stores: [],
  products: [],
  load: async () => {
    try {
      const { data, error } = await supabase.from("shop_favorites").select("store_id, product_id").order("created_at", { ascending: false });
      if (error || !Array.isArray(data)) return;
      const rows = data as Row[];
      set({ status: "ready", stores: rows.flatMap((r) => text(r.store_id) ?? []), products: rows.flatMap((r) => text(r.product_id) ?? []) });
    } catch {
      // What's on screen stays.
    }
  },
  set: async (kind, id, on) => {
    const key = listOf(kind);
    const put = (now: boolean) => set((s) => ({ ...s, [key]: now ? [id, ...s[key].filter((x) => x !== id)] : s[key].filter((x) => x !== id) }));
    const was = get()[key].includes(id);
    put(on);
    try {
      const { error } = await supabase.rpc("set_favorite", { p_store: kind === "store" ? id : null, p_product: kind === "product" ? id : null, p_on: on });
      if (!error) return null;
      put(was);
      return error.code === "P0001" ? error.message : "That didn't save. Try again.";
    } catch {
      put(was);
      return "You're offline. That wasn't saved.";
    }
  },
  forget: () => set({ status: "idle", stores: [], products: [] }),
}));

// ── Where it is ──
export interface Tracking {
  driver: string; vehicle: string | null; plate: string | null; pickedUp: boolean;
  /** Stops before this door. */
  ahead: number;
  /** Minutes from midnight, Pacific. Null when there's no plan recent enough to trust. */
  etaMin: number | null;
  /** Only while this door is next, and only when the phone reported in the last 90 seconds. */
  at: { lat: number; lng: number } | null;
  door: { lat: number; lng: number } | null;
}
export function readTracking(data: unknown): Tracking | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const r = data as Row, driver = text(r.driver), ahead = num(r.stops_ahead);
  if (!driver || ahead === null) return null;
  return { driver, vehicle: text(r.vehicle), plate: text(r.plate), pickedUp: r.picked_up === true, ahead, etaMin: num(r.eta_min), at: point(r.at), door: point(r.door) };
}
/** Undefined when it couldn't be asked. What's on screen stays. */
export async function fetchTracking(orderId: string): Promise<Tracking | null | undefined> {
  try {
    const { data, error } = await supabase.rpc("shop_tracking", { p_order: orderId });
    return error ? undefined : readTracking(data);
  } catch {
    return undefined;
  }
}
