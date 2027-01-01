import { supabase } from "@/lib/supabase";
import { OFFLINE, readMyProduct, type MyProduct } from "./data";

/** A store's week, what shoppers couldn't find, notes to write, and stock by barcode. */
type Row = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((r): r is Row => typeof r === "object" && r !== null) : []);

export interface Pulse { orders: number; ordersBefore: number; cents: number; centsBefore: number; answerMinutes: number | null; hadPercent: number | null; missed: number; low: number }
export function readPulse(v: unknown): Pulse | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Row, orders = num(r.orders);
  return orders === null ? null : { orders, ordersBefore: num(r.orders_before) ?? 0, cents: num(r.cents) ?? 0, centsBefore: num(r.cents_before) ?? 0, answerMinutes: num(r.answer_minutes), hadPercent: num(r.had_percent), missed: num(r.missed) ?? 0, low: num(r.low) ?? 0 };
}
/** Null when it's off. Undefined when it didn't load. */
export async function fetchPulse(storeId: string): Promise<Pulse | null | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("store_pulse", { p_store: storeId });
    return error ? (status === 404 ? null : undefined) : readPulse(data);
  } catch {
    return undefined;
  }
}
export async function fetchDemand(storeId: string): Promise<{ term: string; people: number }[] | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("store_demand", { p_store: storeId });
    if (error) return status === 404 ? [] : undefined;
    return rows(data).flatMap((r) => { const term = text(r.term), people = num(r.people); return term && people ? [{ term, people }] : []; });
  } catch {
    return undefined;
  }
}
export async function fetchGiftNotes(storeId: string): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.rpc("store_gift_notes", { p_store: storeId });
    return Object.fromEntries(rows(data).flatMap((r) => { const id = text(r.order_id), note = text(r.note); return id && note ? [[id, note]] : []; }));
  } catch {
    return {};
  }
}

/** The camera and a scanner gun both read this. An iPhone reads a UPC-A code with a zero in front. */
export const cleanBarcode = (raw: string): string | null => {
  const code = raw.trim();
  return /^[0-9A-Za-z._-]{4,64}$/.test(code) ? code : null;
};
const COLUMNS = "id, source, external_id, name, description, price_cents, stock, image_url, status, blocked_reason";
/** Null when no product here has that barcode. */
export async function findByBarcode(storeId: string, code: string): Promise<MyProduct | null | undefined> {
  const same = code.length === 13 && code.startsWith("0") ? [code, code.slice(1)] : code.length === 12 ? [code, `0${code}`] : [code];
  try {
    for (const column of ["barcode", "external_id"]) {
      const { data, error } = await supabase.from("products").select(COLUMNS).eq("store_id", storeId).in(column, same).limit(1);
      if (error) return undefined;
      const found = rows(data).flatMap((r) => readMyProduct(r) ?? [])[0];
      if (found) return found;
    }
    return null;
  } catch {
    return undefined;
  }
}
/** On sale, with two or fewer left. */
export async function fetchLow(storeId: string): Promise<MyProduct[]> {
  try {
    const { data, error } = await supabase.from("products").select(COLUMNS).eq("store_id", storeId).eq("status", "live").lte("stock", 2).order("stock").order("name").limit(20);
    return error ? [] : rows(data).flatMap((r) => readMyProduct(r) ?? []);
  } catch {
    return [];
  }
}
export async function findByName(storeId: string, name: string, most = 8): Promise<MyProduct[] | undefined> {
  const like = name.trim().replace(/[%_\\,()]/g, " ");
  if (like.trim().length < 2) return [];
  try {
    const { data, error } = await supabase.from("products").select(COLUMNS).eq("store_id", storeId).ilike("name", `%${like}%`).order("name").limit(most);
    return error ? undefined : rows(data).flatMap((r) => readMyProduct(r) ?? []);
  } catch {
    return undefined;
  }
}
/** Null when it saved. A null count means the store doesn't count this one. */
export async function setStock(productId: string, stock: number | null, barcode: string | null = null): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("set_product_stock", { p_product: productId, p_stock: stock, p_barcode: barcode });
    return !error ? null : error.hint === "said" ? error.message : "That didn't save. Try again.";
  } catch {
    return OFFLINE;
  }
}
