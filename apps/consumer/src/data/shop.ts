import type { StoreDay } from "@rapidual/shared";
import { supabase } from "@/lib/supabase";

/** Local stores and their products. The database shows only what's live, so nothing here filters for that. */
export interface ShopStore { id: string; name: string; category: string; about: string | null; line1: string; city: string; openNow: boolean; miles: number | null; products: number }
export interface StorePage { id: string; name: string; category: string; about: string | null; phone: string | null; line1: string; city: string; lat: number; lng: number; hours: StoreDay[]; closedDays: string[] }
export interface Product { id: string; storeId: string; name: string; description: string | null; priceCents: number; imageUrl: string | null; /** Null when the store doesn't count it. */ stock: number | null }
export interface Found { id: string; storeId: string; storeName: string; name: string; priceCents: number; imageUrl: string | null; inStock: boolean }

export const PAGE = 40;
export const CATEGORY: Record<string, string> = {
  gifts: "Gifts", kids: "Kids", party: "Party", flowers: "Flowers", books: "Books", home: "Home", beauty: "Beauty",
  clothing: "Clothing", pets: "Pets", sports: "Sports", grocery: "Grocery", other: "More",
};

type Row = Record<string, unknown>;
const rows = (data: unknown): Row[] => (Array.isArray(data) ? data.filter((r): r is Row => typeof r === "object" && r !== null) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A picture has to come over https, or it isn't shown. */
const image = (v: unknown): string | null => (typeof v === "string" && v.startsWith("https://") ? v : null);

/** Null when it isn't a product we can sell: a missing price must never look free. */
export function readProduct(r: Row): Product | null {
  const id = text(r.id), storeId = text(r.store_id), name = text(r.name), priceCents = num(r.price_cents);
  if (!id || !storeId || !name || priceCents === null || priceCents <= 0) return null;
  return { id, storeId, name, description: text(r.description), priceCents, imageUrl: image(r.image_url), stock: num(r.stock) };
}
const PRODUCT = "id, store_id, name, description, price_cents, image_url, stock";

/** Open stores first, then the nearest. Undefined when it didn't load. */
export async function fetchStores(near: { lat: number; lng: number } | null): Promise<ShopStore[] | undefined> {
  try {
    const { data, error } = await supabase.rpc("live_stores", { p_lat: near?.lat ?? null, p_lng: near?.lng ?? null });
    if (error) return undefined;
    return rows(data).flatMap((r) => {
      const id = text(r.id), name = text(r.name);
      return id && name ? [{ id, name, category: text(r.category) ?? "other", about: text(r.about), line1: text(r.line1) ?? "", city: text(r.city) ?? "", openNow: r.open_now === true, miles: num(r.miles), products: num(r.products) ?? 0 }] : [];
    });
  } catch {
    return undefined;
  }
}

/** Null when the store isn't in the shop. Undefined when it didn't load. */
export async function fetchStore(id: string): Promise<StorePage | null | undefined> {
  try {
    const { data, error } = await supabase.from("stores")
      .select("id, name, category, about, phone, line1, city, lat, lng, store_hours(weekday, opens, closes), store_closed_days(day)").eq("id", id).maybeSingle();
    if (error) return undefined;
    if (!data) return null;
    const r = data as unknown as Row;
    return {
      id, name: text(r.name) ?? "Store", category: text(r.category) ?? "other", about: text(r.about), phone: text(r.phone), line1: text(r.line1) ?? "", city: text(r.city) ?? "",
      lat: num(r.lat) ?? 0, lng: num(r.lng) ?? 0,
      hours: rows(r.store_hours).flatMap((h) => { const weekday = num(h.weekday), opens = text(h.opens), closes = text(h.closes); return weekday !== null && opens && closes ? [{ weekday, opens, closes }] : []; }),
      closedDays: rows(r.store_closed_days).flatMap((d) => text(d.day) ?? []),
    };
  } catch {
    return undefined;
  }
}

export type ShopSort = "name" | "low" | "high";
/** One page of a store's products, by name unless they ask otherwise. Undefined when it didn't load. */
export async function fetchProducts(storeId: string, page: number, sort: ShopSort = "name"): Promise<Product[] | undefined> {
  try {
    const all = supabase.from("products").select(PRODUCT).eq("store_id", storeId).eq("status", "live").is("blocked_reason", null);
    const { data, error } = await (sort === "name" ? all : all.order("price_cents", { ascending: sort === "low" })).order("name").order("id").range(page * PAGE, page * PAGE + PAGE - 1);
    return error ? undefined : rows(data).flatMap((r) => readProduct(r) ?? []);
  } catch {
    return undefined;
  }
}

/** Products by id, for the cart and a product's own page. One that's gone isn't in the answer. */
export async function fetchProductsById(ids: readonly string[]): Promise<Product[] | undefined> {
  if (ids.length === 0) return [];
  try {
    const { data, error } = await supabase.from("products").select(PRODUCT).in("id", [...ids]).eq("status", "live").is("blocked_reason", null);
    return error ? undefined : rows(data).flatMap((r) => readProduct(r) ?? []);
  } catch {
    return undefined;
  }
}

/** Forgives typos. In one store, or in all of them. */
export async function searchProducts(query: string, storeId: string | null = null): Promise<Found[] | undefined> {
  if (query.trim().length < 2) return [];
  try {
    const { data, error } = await supabase.rpc("search_products", { p_query: query, p_store: storeId });
    if (error) return undefined;
    return rows(data).flatMap((r) => {
      const id = text(r.id), store = text(r.store_id), name = text(r.name), priceCents = num(r.price_cents);
      return id && store && name && priceCents !== null && priceCents > 0
        ? [{ id, storeId: store, storeName: text(r.store_name) ?? "", name, priceCents, imageUrl: image(r.image_url), inStock: r.in_stock === true }] : [];
    });
  } catch {
    return undefined;
  }
}
