import { keep } from "@/lib/lastSeen";
import { supabase } from "@/lib/supabase";

/** Orders from local stores: the price, the order, and what became of it. */
export type QuoteProblem = "off" | "address" | "area" | "closed" | "gone" | "stock" | "stores" | "far" | "store_closed" | "minimum" | "hours";
export interface ShopQuote { problem: QuoteProblem | null; name: string | null; itemsCents: number; deliveryCents: number; taxCents: number | null; totalCents: number | null; minimumCents: number; /** When stores can be ordered from, like "09:00". */ from: string | null; until: string | null }
export type ShopOrderState = "placing" | "placed" | "confirmed" | "canceled" | "expired";
export interface ShopOrderItem { id: string; storeId: string; name: string; priceCents: number; qty: number; /** Null until the store answers. */ confirmed: number | null; refunded: number; productId: string | null; /** The item this went in place of. */ replaces: string | null }
export interface ShopOrder {
  id: string; state: ShopOrderState; endReason: "customer" | "stores" | "payment" | "unpaid" | null;
  line1: string | null; city: string | null; createdAt: string; confirmBy: string | null;
  /** Where a paid order is. Null before it's paid. */
  delivery: "waiting" | "on_the_way" | "delivered" | "problem" | "closed" | null; deliveredAt: string | null;
  itemsCents: number; taxCents: number; deliveryCents: number; finalItemsCents: number | null; finalTaxCents: number | null;
  stores: { id: string; name: string; state: "waiting" | "confirmed" | "declined" | "missed"; /** 1 to 5, once they've rated it. */ rating: number | null }[]; items: ShopOrderItem[];
}
export interface ShopReceiptLine { kind: "payment" | "refund"; status: string; cents: number }

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const PROBLEMS = ["off", "address", "area", "closed", "gone", "stock", "stores", "far", "store_closed", "minimum", "hours"];
const STATES = ["placing", "placed", "confirmed", "canceled", "expired"];

export function readQuote(data: unknown): ShopQuote | null {
  if (!isRow(data)) return null;
  const itemsCents = num(data.items_cents), deliveryCents = num(data.delivery_cents);
  if (itemsCents === null || deliveryCents === null) return null;
  const said = text(data.problem);
  const totalCents = num(data.total_cents);
  // A reason this app doesn't know, or no total, still means it can't be ordered.
  const problem = said === null ? (totalCents === null ? "area" : null) : PROBLEMS.includes(said) ? (said as QuoteProblem) : "off";
  return { problem, name: text(data.name), itemsCents, deliveryCents, taxCents: num(data.tax_cents), totalCents, minimumCents: num(data.minimum_cents) ?? 0, from: text(data.order_from), until: text(data.order_until) };
}

export function readShopOrder(r: unknown): ShopOrder | null {
  if (!isRow(r)) return null;
  const id = text(r.id), state = text(r.state), createdAt = text(r.created_at), itemsCents = num(r.items_cents), taxCents = num(r.tax_cents), deliveryCents = num(r.delivery_cents);
  if (!id || !state || !STATES.includes(state) || !createdAt || itemsCents === null || taxCents === null || deliveryCents === null) return null;
  return {
    id, state: state as ShopOrderState, endReason: text(r.end_reason) as ShopOrder["endReason"], line1: text(r.line1), city: text(r.city), createdAt, confirmBy: text(r.confirm_by),
    delivery: (["waiting", "on_the_way", "delivered", "problem", "closed"] as const).find((d) => d === r.delivery) ?? null, deliveredAt: text(r.delivered_at),
    itemsCents, taxCents, deliveryCents, finalItemsCents: num(r.final_items_cents), finalTaxCents: num(r.final_tax_cents),
    stores: rows(r.shop_order_stores).flatMap((s) => { const sid = text(s.store_id); return sid ? [{ id: sid, name: text(s.store_name) ?? "Store", state: (text(s.state) ?? "waiting") as ShopOrder["stores"][number]["state"], rating: num(s.rating) }] : []; }),
    items: rows(r.shop_order_stores).flatMap((s) => rows(s.shop_order_items)).flatMap((i) => {
      const iid = text(i.id), storeId = text(i.store_id), name = text(i.name), priceCents = num(i.price_cents), qty = num(i.qty);
      return iid && storeId && name && priceCents !== null && qty !== null ? [{ id: iid, storeId, name, priceCents, qty, confirmed: num(i.confirmed_qty), refunded: num(i.refunded_qty) ?? 0, productId: text(i.product_id), replaces: text(i.replaces) }] : [];
    }),
  };
}

// Items take every column, so a server without the newest ones still answers.
const COLUMNS = "id, state, end_reason, line1, city, created_at, confirm_by, delivery, delivered_at, items_cents, tax_cents, delivery_cents, final_items_cents, final_tax_cents, shop_order_stores(store_id, store_name, state, rating, shop_order_items(*))";

/** Null when it didn't load. */
export async function quoteShopOrder(addressId: string, items: readonly { productId: string; qty: number }[]): Promise<ShopQuote | null> {
  try {
    const { data, error } = await supabase.rpc("quote_shop_order", { p_address: addressId, p_items: items.map((i) => ({ product_id: i.productId, qty: i.qty })) });
    return error ? null : readQuote(data);
  } catch {
    return null;
  }
}

/** Null when there's no such order. Undefined when it didn't load. */
export async function fetchShopOrder(id: string): Promise<{ order: ShopOrder; receipt: ShopReceiptLine[] } | null | undefined> {
  try {
    const [found, paid] = await Promise.all([supabase.from("shop_orders").select(COLUMNS).eq("id", id).setHeader(...keep).maybeSingle(), supabase.rpc("shop_receipt", { p_order: id }).setHeader(...keep)]);
    if (found.error || paid.error) return undefined;
    if (!found.data) return null;
    const order = readShopOrder(found.data);
    if (!order) return undefined;
    return { order, receipt: rows(paid.data).flatMap((r) => { const cents = num(r.cents), status = text(r.status); return cents !== null && status && (r.kind === "payment" || r.kind === "refund") ? [{ kind: r.kind, status, cents }] : []; }) };
  } catch {
    return undefined;
  }
}

/** Their latest orders. Only their own: an admin's session could read everyone's. */
export async function fetchShopOrders(userId: string): Promise<ShopOrder[] | undefined> {
  try {
    const { data, error } = await supabase.from("shop_orders").select(COLUMNS).eq("user_id", userId).neq("state", "expired").order("created_at", { ascending: false }).limit(30).setHeader(...keep);
    return error ? undefined : rows(data).flatMap((r) => readShopOrder(r) ?? []);
  } catch {
    return undefined;
  }
}

/** Null when it's canceled. Otherwise, what to tell them. */
export async function cancelShopOrder(id: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("cancel_shop_order", { p_order: id });
    if (!error) return null;
    return error.hint === "packed" ? error.message : "That didn't cancel. Try again.";
  } catch {
    return "That didn't cancel. Try again.";
  }
}

/** For 30 days after it came. Null when it saved. */
export async function rateStore(orderId: string, storeId: string, stars: number, note: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("rate_store", { p_order: orderId, p_store: storeId, p_stars: stars, p_note: note });
    return error ? "That didn't save. Try again." : null;
  } catch {
    return "You're offline. That wasn't saved.";
  }
}

/** What they'll pay as it stands, or did pay. */
export const orderTotalCents = (o: ShopOrder): number => (o.finalItemsCents ?? o.itemsCents) + (o.finalTaxCents ?? o.taxCents) + o.deliveryCents;
