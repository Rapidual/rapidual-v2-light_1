import { inBatches, pacificDate, type CatalogRow, type StoreDay } from "@rapidual/shared";
import { currentUserId } from "@/lib/live";
import { supabase } from "@/lib/supabase";

/** The store's side: their account, stores, products, and orders. The database checks every read and write. */
export type PartnerStatus = "applied" | "approved" | "paused" | "declined";
export type StoreStatus = "draft" | "submitted" | "live" | "paused" | "returned";
export interface MyStore { id: string; name: string; category: string; about: string | null; phone: string | null; line1: string; city: string; zip: string; lat: number; lng: number; status: StoreStatus; note: string | null; hours: StoreDay[]; closedDays: string[] }
export interface MyPartner { id: string; name: string; status: PartnerStatus; note: string | null; stores: MyStore[] }
export type ProductStatus = "draft" | "live" | "hidden";
export interface MyProduct { id: string; source: string; externalId: string; name: string; description: string | null; priceCents: number; stock: number | null; imageUrl: string | null; status: ProductStatus; blocked: string | null }
export interface OrderItem { id: string; name: string; priceCents: number; qty: number; confirmed: number | null; /** They said something similar is fine if this is out. */ wantsSwap: boolean; /** The item this went in place of. */ replaces: string | null }
export interface StoreOrder { id: string; state: "waiting" | "confirmed" | "declined" | "missed"; orderState: string; confirmBy: string | null; placedAt: string; /** When the driver took it. */ pickedUpAt: string | null; items: OrderItem[] }

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const one = <T extends string>(v: unknown, all: readonly T[], other: T): T => all.find((x) => x === v) ?? other;
export const OFFLINE = "You're offline. That wasn't saved.";

function readStore(s: Row): MyStore | null {
  const id = text(s.id), name = text(s.name), line1 = text(s.line1);
  if (!id || !name || !line1) return null;
  return {
    id, name, category: text(s.category) ?? "other", about: text(s.about), phone: text(s.phone), line1, city: text(s.city) ?? "", zip: text(s.zip) ?? "", lat: num(s.lat) ?? 0, lng: num(s.lng) ?? 0,
    status: one(s.status, ["draft", "submitted", "live", "paused", "returned"] as const, "draft"), note: text(s.review_note),
    hours: rows(s.store_hours).flatMap((h) => { const weekday = num(h.weekday), opens = text(h.opens), closes = text(h.closes); return weekday !== null && opens && closes ? [{ weekday, opens, closes }] : []; }),
    closedDays: rows(s.store_closed_days).flatMap((d) => text(d.day) ?? []).sort(),
  };
}
export function readPartner(p: unknown): MyPartner | null {
  if (!isRow(p)) return null;
  const id = text(p.id), name = text(p.name);
  if (!id || !name) return null;
  return { id, name, status: one(p.status, ["applied", "approved", "paused", "declined"] as const, "applied"), note: text(p.review_note), stores: rows(p.stores).flatMap((s) => readStore(s) ?? []).sort((a, b) => a.name.localeCompare(b.name)) };
}

/** Null when this person has no store account. Undefined when it didn't load. Asked by their own id, since an admin can read every partner. */
export async function fetchMyPartner(): Promise<MyPartner | null | undefined> {
  try {
    const uid = await currentUserId();
    if (!uid) return undefined;
    const { data, error } = await supabase.from("partner_members")
      .select("partners(id, name, status, review_note, stores(id, name, category, about, phone, line1, city, zip, lat, lng, status, review_note, store_hours(weekday, opens, closes), store_closed_days(day)))").eq("user_id", uid).maybeSingle();
    if (error) return undefined;
    return data ? readPartner((data as unknown as Row).partners) ?? undefined : null;
  } catch {
    return undefined;
  }
}

export async function fetchApplyOpen(): Promise<boolean | undefined> {
  try {
    const { data, error } = await supabase.rpc("partner_applications_open");
    return error ? undefined : data === true;
  } catch {
    return undefined;
  }
}

/** Runs a write. Null when it saved, or what to tell them. A hint marks words written for a person. */
async function write(call: () => PromiseLike<{ error: { message: string; hint?: string | null } | null }>, says: Record<string, string> = {}, fallback = "That didn't save. Try again."): Promise<string | null> {
  try {
    const { error } = await call();
    return error ? says[error.hint ?? ""] ?? fallback : null;
  } catch {
    return OFFLINE;
  }
}

export const applyAsPartner = (name: string, contact: string, phone: string) =>
  write(() => supabase.rpc("apply_as_partner", { p_name: name, p_contact: contact, p_phone: phone }), { closed: "We aren't taking new stores yet." }, "That didn't send. Check each answer and try again.");

export interface StoreFields { name: string; category: string; about: string; phone: string; line1: string; city: string; zip: string; lat: number; lng: number; hours: StoreDay[] }
export const saveStore = (id: string | null, f: StoreFields) =>
  write(() => supabase.rpc("save_store", {
    p_store: id, p_name: f.name, p_category: f.category, p_line1: f.line1, p_city: f.city, p_zip: f.zip, p_lat: f.lat, p_lng: f.lng, p_hours: f.hours, p_about: f.about || null, p_phone: f.phone || null,
  }), { limit: "Call us to add more stores." }, "That didn't save. Check each answer and try again.");
export const submitStore = (id: string) =>
  write(() => supabase.rpc("submit_store", { p_store: id }), { hours: "Add opening hours first.", products: "Publish at least one product first." }, "That didn't send. Try again.");
export const setClosed = (id: string, day: string, closed: boolean) => write(() => supabase.rpc("set_store_closed", { p_store: id, p_day: day, p_closed: closed }));
export const closedToday = (store: MyStore, now: Date = new Date()): boolean => store.closedDays.includes(pacificDate(now));

// ── Products ─────────────────────────────────────────────────
export const PRODUCT_PAGE = 50;
export function readMyProduct(r: Row): MyProduct | null {
  const id = text(r.id), name = text(r.name), priceCents = num(r.price_cents), externalId = text(r.external_id);
  if (!id || !name || priceCents === null || !externalId) return null;
  return { id, source: text(r.source) ?? "manual", externalId, name, description: text(r.description), priceCents, stock: num(r.stock), imageUrl: text(r.image_url), status: one(r.status, ["draft", "live", "hidden"] as const, "draft"), blocked: text(r.blocked_reason) };
}
export interface ProductPage { list: MyProduct[]; counts: Record<ProductStatus, number> }

/** One page of one kind, and how many there are of each. */
export async function fetchMyProducts(storeId: string, status: ProductStatus, page: number): Promise<ProductPage | undefined> {
  try {
    const count = (s: ProductStatus) => supabase.from("products").select("id", { count: "exact", head: true }).eq("store_id", storeId).eq("status", s);
    const [list, draft, live, hidden] = await Promise.all([
      supabase.from("products").select("id, source, external_id, name, description, price_cents, stock, image_url, status, blocked_reason").eq("store_id", storeId).eq("status", status).order("name").order("id").range(page * PRODUCT_PAGE, page * PRODUCT_PAGE + PRODUCT_PAGE - 1),
      count("draft"), count("live"), count("hidden"),
    ]);
    if (list.error || draft.error || live.error || hidden.error) return undefined;
    return { list: rows(list.data).flatMap((r) => readMyProduct(r) ?? []), counts: { draft: draft.count ?? 0, live: live.count ?? 0, hidden: hidden.count ?? 0 } };
  } catch {
    return undefined;
  }
}
export async function fetchMyProduct(id: string): Promise<MyProduct | null | undefined> {
  try {
    const { data, error } = await supabase.from("products").select("id, source, external_id, name, description, price_cents, stock, image_url, status, blocked_reason").eq("id", id).maybeSingle();
    return error ? undefined : isRow(data) ? readMyProduct(data) : null;
  } catch {
    return undefined;
  }
}

/** Sends a file's rows, 500 at a time. If one batch fails, the ones before it are saved, and sending the file again is safe. */
export async function saveProducts(storeId: string, source: "manual" | "csv", list: readonly CatalogRow[], onProgress?: (saved: number) => void): Promise<{ added: number; updated: number; problem: string | null }> {
  const total = { added: 0, updated: 0 };
  for (const batch of inBatches(list)) {
    try {
      const { data, error } = await supabase.rpc("save_products", { p_store: storeId, p_source: source, p_rows: batch });
      if (error) return { ...total, problem: error.hint === "limit" ? "That's more than 20,000 products. Call us." : "Some didn't save. Send the file again to finish." };
      const row = rows(data)[0];
      total.added += num(row?.added) ?? 0;
      total.updated += num(row?.updated) ?? 0;
      onProgress?.(total.added + total.updated);
    } catch {
      return { ...total, problem: "You're offline. Send the file again to finish." };
    }
  }
  return { ...total, problem: null };
}
export const setProductStatus = (storeId: string, ids: readonly string[], status: "live" | "hidden") => write(() => supabase.rpc("set_product_status", { p_store: storeId, p_products: [...ids], p_status: status }));
/** Puts one on sale by the id it was saved with, right after it's added. */
export async function publishAdded(storeId: string, externalId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.from("products").select("id").eq("store_id", storeId).eq("external_id", externalId).limit(1);
    const id = error ? null : text(rows(data)[0]?.id);
    return id ? await setProductStatus(storeId, [id], "live") : "It's saved, but not on sale yet. Try again.";
  } catch {
    return "It's saved, but not on sale yet. Try again when you're back online.";
  }
}
/** Every draft there is, however many pages. */
export async function publishDrafts(storeId: string): Promise<string | null> {
  try {
    for (let round = 0; round < 40; round += 1) {
      const { data, error } = await supabase.from("products").select("id").eq("store_id", storeId).eq("status", "draft").is("blocked_reason", null).limit(500);
      if (error) return "Some weren't published. Try again.";
      const ids = rows(data).flatMap((r) => text(r.id) ?? []);
      if (ids.length === 0) return null;
      const problem = await setProductStatus(storeId, ids, "live");
      if (problem) return problem;
    }
    return "Some weren't published. Try again.";
  } catch {
    return OFFLINE;
  }
}

// ── Orders ───────────────────────────────────────────────────
export function readStoreOrder(r: Row): StoreOrder | null {
  const id = text(r.order_id), placedAt = text(r.placed_at);
  if (!id || !placedAt) return null;
  return {
    id, placedAt, state: one(r.state, ["waiting", "confirmed", "declined", "missed"] as const, "waiting"), orderState: text(r.order_state) ?? "placed", confirmBy: text(r.confirm_by), pickedUpAt: text(r.picked_up_at),
    items: rows(r.items).flatMap((i) => { const iid = text(i.id), name = text(i.name), priceCents = num(i.price_cents), qty = num(i.qty); return iid && name && priceCents !== null && qty !== null ? [{ id: iid, name, priceCents, qty, confirmed: num(i.confirmed_qty), wantsSwap: i.if_out === "swap", replaces: text(i.replaces) }] : []; }),
  };
}
export async function fetchStoreOrders(storeId: string): Promise<StoreOrder[] | undefined> {
  try {
    const { data, error } = await supabase.rpc("store_orders", { p_store: storeId });
    return error ? undefined : rows(data).flatMap((r) => readStoreOrder(r) ?? []);
  } catch {
    return undefined;
  }
}
/** What was written down: their answer, or that it's too late. */
export async function answerOrder(orderId: string, storeId: string, have: Readonly<Record<string, number>>, swaps: Readonly<Record<string, { productId: string; qty: number }>> = {}): Promise<{ ok: true; state: string } | { ok: false; message: string }> {
  try {
    const { data, error } = await supabase.rpc("answer_shop_order", {
      p_order: orderId, p_store: storeId,
      p_items: Object.entries(have).map(([id, qty]) => ({ id, qty, ...(swaps[id] ? { swap: { product_id: swaps[id].productId, qty: swaps[id].qty } } : {}) })),
    });
    // A hint marks words written for a person.
    return error || typeof data !== "string" ? { ok: false, message: error?.hint === "swap" ? error.message : "That didn't send. Try again." } : { ok: true, state: data };
  } catch {
    return { ok: false, message: "You're offline. That didn't send." };
  }
}
export interface SwapIdea { id: string; name: string; priceCents: number; imageUrl: string | null; /** Null when the store doesn't count it. */ stock: number | null }
/** What they could send instead, closest first. Undefined when it didn't load. */
export async function fetchSwapIdeas(itemId: string, search: string): Promise<SwapIdea[] | undefined> {
  try {
    const { data, error } = await supabase.rpc("swap_ideas", { p_item: itemId, p_search: search.trim() || null });
    return error ? undefined : rows(data).flatMap((r) => { const id = text(r.id), name = text(r.name), priceCents = num(r.price_cents); return id && name && priceCents !== null ? [{ id, name, priceCents, imageUrl: text(r.image_url), stock: num(r.stock) }] : []; });
  } catch {
    return undefined;
  }
}
/** What goes on the bag, so the driver can match it. */
export const orderCode = (id: string): string => id.replace(/-/g, "").slice(0, 6).toUpperCase();
export const waiting = (o: StoreOrder): boolean => o.state === "waiting" && o.orderState === "placed";

export interface BestSeller { name: string; sold: number; cents: number }
/** Paid orders from the last 30 days, less refunds. Undefined when it didn't load. */
export async function fetchBestSellers(storeId: string): Promise<BestSeller[] | undefined> {
  try {
    const { data, error } = await supabase.rpc("store_best_sellers", { p_store: storeId });
    return error ? undefined : rows(data).flatMap((r) => { const name = text(r.name); return name ? [{ name, sold: num(r.sold) ?? 0, cents: num(r.cents) ?? 0 }] : []; });
  } catch {
    return undefined;
  }
}

export interface Ratings { average: number; count: number; notes: { stars: number; note: string; at: string }[] }
/** Null when nobody has rated the store. Undefined when it didn't load. */
export async function fetchRatings(storeId: string): Promise<Ratings | null | undefined> {
  try {
    const { data, error } = await supabase.rpc("store_ratings", { p_store: storeId });
    if (error) return undefined;
    const r = rows([data])[0] ?? {}, average = num(r.average), count = num(r.count);
    return average === null || !count ? null : { average, count, notes: rows(r.notes).flatMap((n) => { const note = text(n.note), at = text(n.at), stars = num(n.stars); return note && at && stars ? [{ note, at, stars }] : []; }) };
  } catch {
    return undefined;
  }
}
