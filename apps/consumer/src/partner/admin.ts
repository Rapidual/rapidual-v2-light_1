import { supabase } from "@/lib/supabase";
import { readPartner, type MyPartner } from "./data";

export interface PartnerReview extends MyPartner { contact: string; phone: string; commissionBps: number; since: string }

/** Admin: everyone who sells with us, or wants to. Undefined when it didn't load. */
export async function fetchPartners(): Promise<PartnerReview[] | undefined> {
  try {
    const { data, error } = await supabase.from("partners")
      .select("id, name, contact_name, phone, status, review_note, commission_bps, created_at, stores(id, name, category, about, phone, line1, city, zip, lat, lng, status, review_note, store_hours(weekday, opens, closes), store_closed_days(day))")
      .order("created_at", { ascending: false }).limit(200);
    if (error || !Array.isArray(data)) return undefined;
    return data.flatMap((r: Record<string, unknown>) => {
      const p = readPartner(r);
      return p ? [{ ...p, contact: String(r.contact_name ?? ""), phone: String(r.phone ?? ""), commissionBps: Number(r.commission_bps ?? 0), since: String(r.created_at ?? "") }] : [];
    });
  } catch {
    return undefined;
  }
}
/** Something here needs an answer from us. */
export const needsReview = (p: PartnerReview): boolean => p.status === "applied" || (p.status === "approved" && p.stores.some((s) => s.status === "submitted"));

async function review(name: "review_partner" | "review_store", key: "p_partner" | "p_store", id: string, status: string, note: string | null): Promise<string | null> {
  try {
    const { error } = await supabase.rpc(name, { [key]: id, p_status: status, p_note: note });
    if (!error) return null;
    // An admin can't review a store they run. The database's words say so.
    return error.code === "42501" ? error.message : "That didn't save. Try again.";
  } catch {
    return "You're offline. That wasn't saved.";
  }
}
export const reviewPartner = (id: string, status: "approved" | "paused" | "declined", note: string | null) => review("review_partner", "p_partner", id, status, note);
export const reviewStore = (id: string, status: "live" | "returned" | "paused", note: string | null) => review("review_store", "p_store", id, status, note);

// ── Store orders ─────────────────────────────────────────────
export interface AdminOrderItem { id: string; name: string; priceCents: number; qty: number; confirmed: number | null; refunded: number }
export interface AdminOrder {
  id: string; state: string; placedAt: string; customer: string | null; phone: string | null; address: string | null; paidCents: number; refundedCents: number; delivery: string | null; driver: string | null;
  stores: { id: string; name: string; state: string; phone: string | null; items: AdminOrderItem[] }[];
}
type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((r): r is Row => typeof r === "object" && r !== null) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number => (typeof v === "number" ? v : 0);
export function readAdminOrder(r: Row): AdminOrder | null {
  const id = text(r.order_id), placedAt = text(r.placed_at);
  if (!id || !placedAt) return null;
  return {
    id, placedAt, state: text(r.state) ?? "", customer: text(r.customer), phone: text(r.phone), address: [text(r.line1), text(r.city)].filter(Boolean).join(", ") || null, paidCents: num(r.paid_cents), refundedCents: num(r.refunded_cents), delivery: text(r.delivery), driver: text(r.driver),
    stores: rows(r.stores).map((s) => ({
      id: text(s.id) ?? "", name: text(s.name) ?? "Store", state: text(s.state) ?? "", phone: text(s.phone),
      items: rows(s.items).flatMap((i) => { const iid = text(i.id); return iid ? [{ id: iid, name: text(i.name) ?? "Item", priceCents: num(i.price_cents), qty: num(i.qty), confirmed: typeof i.confirmed_qty === "number" ? i.confirmed_qty : null, refunded: num(i.refunded_qty) }] : []; }),
    })),
  };
}
export async function fetchAdminOrders(): Promise<AdminOrder[] | undefined> {
  try {
    const { data, error } = await supabase.rpc("admin_shop_orders", { p_limit: 50 });
    return error ? undefined : rows(data).flatMap((r) => readAdminOrder(r) ?? []);
  } catch {
    return undefined;
  }
}
/** What the customer gets back, or why nothing was sent. */
export async function refundItems(orderId: string, items: readonly { id: string; qty: number }[], note: string, storePays: boolean): Promise<{ cents: number } | { message: string }> {
  try {
    const { data, error } = await supabase.rpc("refund_shop_order", { p_order: orderId, p_items: items, p_note: note, p_store_pays: storePays });
    if (!error && typeof data === "number") return { cents: data };
    return { message: error?.hint === "unpaid" ? "Their card hasn't been charged yet. Try again in a minute." : error?.hint === "items" ? "Some of that was already refunded. Go back and check." : "That didn't send. Try again." };
  } catch {
    return { message: "You're offline. That didn't send." };
  }
}

/** After a delivery went wrong: send it out again, or close it. */
export async function resolveDelivery(orderId: string, again: boolean): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("resolve_shop_delivery", { p_order: orderId, p_again: again });
    return error ? (error.hint === "state" ? "This was already settled. Go back and check." : "That didn't save. Try again.") : null;
  } catch {
    return "You're offline. That wasn't saved.";
  }
}
export interface Fit { driverId: string; online: boolean; stopsLeft: number; /** Null when we don't know where they are. */ minutes: number | null }
/** Who's working today, and what this order adds to their route. Best first. */
export async function fetchFits(orderId: string): Promise<Fit[] | undefined> {
  try {
    const { data, error } = await supabase.rpc("suggest_drivers", { p_order: orderId });
    return error ? undefined : rows(data).flatMap((r) => { const id = text(r.driver_id); return id ? [{ driverId: id, online: r.online === true, stopsLeft: num(r.stops_left), minutes: typeof r.added_minutes === "number" ? r.added_minutes : null }] : []; });
  } catch {
    return undefined;
  }
}

/** Takes a product off sale until the reason is cleared. The store sees why. */
export async function blockProduct(id: string, reason: string | null): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("block_product", { p_product: id, p_reason: reason ?? "" });
    return error ? "That didn't save. Try again." : null;
  } catch {
    return "You're offline. That wasn't saved.";
  }
}

export interface TakenDown { id: string; name: string; storeName: string; reason: string }
/** Admin: every product we've taken off sale. Undefined when it didn't load. */
export async function fetchTakenDown(): Promise<TakenDown[] | undefined> {
  try {
    const { data, error } = await supabase.from("products").select("id, name, blocked_reason, stores(name)").not("blocked_reason", "is", null).order("name").limit(200);
    if (error) return undefined;
    return rows(data).flatMap((r) => { const id = text(r.id), store = r.stores; return id ? [{ id, name: text(r.name) ?? "", reason: text(r.blocked_reason) ?? "", storeName: store && typeof store === "object" && "name" in store ? text(store.name) ?? "" : "" }] : []; });
  } catch {
    return undefined;
  }
}
