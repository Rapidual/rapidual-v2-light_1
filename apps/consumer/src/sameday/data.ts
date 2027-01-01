import { keep } from "@/lib/lastSeen";
import { see, seen } from "@/lib/seen";
import { supabase } from "@/lib/supabase";

/** Same-Day Stores: the retailers, their items, the price, and an order. Everything here comes from the server. Nothing is made up on the phone. */
export interface Chain { id: string; name: string; category: string; logo: string | null; items: number }
export interface Shop {
  on: boolean; open: boolean; dayOff: boolean; /** "08:00" */ from: string; cutoff: string;
  deliveryCents: number; bundleCents: number; minimumCents: number; capCents: number; maxRetailers: number;
  waitingForPharmacy: boolean; chains: Chain[];
}
export interface Item { id: string; chainId: string; name: string; detail: string | null; category: string; priceCents: number; image: string | null; maxQty: number }
export type Problem = "off" | "address" | "area" | "closed" | "early" | "cutoff" | "run" | "gone" | "qty" | "retailers" | "cap" | "minimum" | "branch";
export interface Quote { problem: Problem | null; name: string | null; itemsCents: number; taxCents: number; deliveryCents: number; bufferCents: number; totalCents: number; holdCents: number; deliverOn: string; withLaundry: boolean; minimumCents: number; capCents: number; /** A partner's code on the delivery fee, or why it did nothing. */ code: string | null; codeOffCents: number; codeSays: string | null }
export interface LaundryRun { orderId: string; date: string; pickup: boolean; chains: string[]; feeCents: number; usualCents: number }

export interface OrderLine { id: string; storeId: string; /** The item in the shop. Null when it was taken out. */ itemId: string | null; name: string; detail: string | null; image: string | null; priceCents: number; qty: number; /** Null until it's bought. */ bought: number | null; refunded: number; lineCents: number | null; replaces: string | null }
export interface Offer { id: string; itemId: string; name: string; detail: string | null; image: string | null; priceCents: number; qty: number; status: "asked" | "approved" | "skipped" | "expired"; answerBy: string }
export interface Order {
  id: string; state: "placing" | "placed" | "confirmed" | "canceled" | "expired"; endReason: string | null;
  delivery: "waiting" | "on_the_way" | "delivered" | "problem" | "closed" | null; deliveredAt: string | null;
  createdAt: string; deliverOn: string | null; startedAt: string | null; withLaundry: string | null; line1: string | null; city: string | null;
  itemsCents: number; taxCents: number; deliveryCents: number; /** What a code took off delivery. */ deliveryOffCents: number; code: string | null; bufferCents: number; finalItemsCents: number | null; finalTaxCents: number | null;
  stores: { id: string; name: string; state: "waiting" | "confirmed" | "declined" | "missed"; ready: boolean }[];
  lines: OrderLine[]; offers: Offer[];
}
export interface ReceiptLine { kind: "payment" | "refund"; status: string; cents: number }

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Logos and product photos live in our own storage, so a retailer changing its site can't break one. */
export const assetUrl = (path: string | null): string | null => (path ? supabase.storage.from("retail-assets").getPublicUrl(path).data.publicUrl : null);

export function readShop(d: unknown): Shop | null {
  if (!isRow(d)) return null;
  const from = text(d.order_from), cutoff = text(d.cutoff), deliveryCents = num(d.delivery_cents), bundleCents = num(d.bundle_cents);
  if (!from || !cutoff || deliveryCents === null || bundleCents === null) return null;
  const logos = d.logos !== false;
  return {
    on: d.on === true, open: d.open === true, dayOff: d.day_off === true, from, cutoff, deliveryCents, bundleCents,
    minimumCents: num(d.minimum_cents) ?? 0, capCents: num(d.cap_cents) ?? 0, maxRetailers: num(d.max_retailers) ?? 1, waitingForPharmacy: d.waiting_for_pharmacy === true,
    chains: rows(d.chains).flatMap((c) => { const id = text(c.id), name = text(c.name); return id && name ? [{ id, name, category: text(c.category) ?? "", logo: logos ? assetUrl(text(c.logo_path)) : null, items: num(c.items) ?? 0 }] : []; }),
  };
}
/** Null when the server is older than this and doesn't have it. Undefined when it didn't load. */
export async function fetchShop(): Promise<Shop | null | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("same_day_shop").setHeader(...keep);
    if (error) return status === 404 ? null : undefined;
    return readShop(data) ?? undefined;
  } catch {
    return undefined;
  }
}

const ITEM = "id, chain_id, name, detail, category, price_cents, image_path, max_qty";
const readItem = (r: Row): Item[] => {
  const id = text(r.id), chainId = text(r.chain_id), name = text(r.name), priceCents = num(r.price_cents), image = assetUrl(text(r.image_path));
  // The server won't sell one without a photo. If one gets here anyway, it isn't shown.
  return id && chainId && name && priceCents !== null && image ? [{ id, chainId, name, detail: text(r.detail), category: text(r.category) ?? "Popular", priceCents, image, maxQty: num(r.max_qty) ?? 1 }] : [];
};
export async function fetchItems(chainId: string): Promise<Item[] | undefined> {
  try {
    const { data, error } = await supabase.from("chain_items").select(ITEM).eq("chain_id", chainId).order("category").order("name").limit(500).setHeader(...keep);
    if (error) return seen<Item[]>(`chain:${chainId}`);
    const items = rows(data).flatMap(readItem);
    for (const item of items) see(`item:${item.id}`, item);
    return see(`chain:${chainId}`, items);
  } catch {
    return seen<Item[]>(`chain:${chainId}`);
  }
}
/** Starts a store's shelf while the finger is still down. */
export const prefetchItems = (chainId: string): void => { void fetchItems(chainId); };
/** A few from every store, for the front page. */
export async function fetchSome(): Promise<Item[] | undefined> {
  try {
    const { data, error } = await supabase.from("chain_items").select(ITEM).order("created_at").limit(200).setHeader(...keep);
    return error ? undefined : rows(data).flatMap(readItem);
  } catch {
    return undefined;
  }
}
export async function fetchItemsById(ids: readonly string[]): Promise<Item[] | undefined> {
  if (ids.length === 0) return [];
  try {
    const { data, error } = await supabase.from("chain_items").select(ITEM).in("id", [...ids]).setHeader(...keep);
    if (error) return ids.flatMap((id) => seen<Item>(`item:${id}`) ?? []);
    const items = rows(data).flatMap(readItem);
    for (const item of items) see(`item:${item.id}`, item);
    return items;
  } catch {
    return undefined;
  }
}
/** Letters that mean something to the search are taken out, so what they typed is only ever words. */
export async function searchItems(typed: string): Promise<Item[] | undefined> {
  const words = typed.replace(/[%_,()*\\"]/g, " ").trim();
  if (words.length < 2) return [];
  try {
    const { data, error } = await supabase.from("chain_items").select(ITEM).ilike("name", `%${words.replace(/\s+/g, "%")}%`).order("name").limit(40);
    return error ? undefined : rows(data).flatMap(readItem);
  } catch {
    return undefined;
  }
}

/** Null when there's no laundry coming that a store is on the way of. Undefined when it didn't load. */
export async function fetchLaundryRun(): Promise<LaundryRun | null | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("my_laundry_run");
    if (error) return status === 404 ? null : undefined;
    if (!isRow(data)) return null;
    const orderId = text(data.order_id), date = text(data.date), feeCents = num(data.fee_cents), usualCents = num(data.usual_cents);
    const chains = Array.isArray(data.chains) ? data.chains.filter((c): c is string => typeof c === "string") : [];
    return orderId && date && feeCents !== null && usualCents !== null && chains.length > 0 ? { orderId, date, pickup: data.kind === "laundry_pickup", chains, feeCents, usualCents } : null;
  } catch {
    return undefined;
  }
}

const PROBLEMS: readonly Problem[] = ["off", "address", "area", "closed", "early", "cutoff", "run", "gone", "qty", "retailers", "cap", "minimum", "branch"];
export function readQuote(q: unknown): Quote | null {
  if (!isRow(q)) return null;
  const n = (k: string) => num(q[k]);
  const itemsCents = n("items_cents"), taxCents = n("tax_cents"), deliveryCents = n("delivery_cents"), bufferCents = n("buffer_cents"), totalCents = n("total_cents"), holdCents = n("hold_cents"), deliverOn = text(q.deliver_on), said = text(q.problem);
  if (itemsCents === null || taxCents === null || deliveryCents === null || bufferCents === null || totalCents === null || holdCents === null || !deliverOn) return null;
  // A reason this app doesn't know still means it can't be ordered.
  return { problem: said === null ? null : PROBLEMS.find((p) => p === said) ?? "off", name: text(q.name), itemsCents, taxCents, deliveryCents, bufferCents, totalCents, holdCents, deliverOn, withLaundry: text(q.laundry_order_id) !== null, minimumCents: n("minimum_cents") ?? 0, capCents: n("cap_cents") ?? 0, code: text(q.code), codeOffCents: n("delivery_off_cents") ?? 0, codeSays: text(q.code_say) };
}
export interface Wanted { itemId: string; qty: number }
/** Null when it didn't load. The branch each store is picked up from is the server's choice, and only the price comes back. */
export async function fetchQuote(addressId: string, items: readonly Wanted[], bundle: boolean, code: string | null = null): Promise<Quote | null> {
  try {
    const { data, error } = await supabase.functions.invoke("same-day-checkout", { body: { action: "quote", addressId, items: [...items], bundle, ...(code ? { code } : {}) } });
    return !error && isRow(data) && data.ok === true ? readQuote(data.quote) : null;
  } catch {
    return null;
  }
}

const COLUMNS = "id, state, end_reason, delivery, delivered_at, created_at, deliver_on, ops_started_at, laundry_order_id, line1, city, items_cents, tax_cents, delivery_cents, delivery_off_cents, promo_code, buffer_cents, final_items_cents, final_tax_cents, shop_order_stores(store_id, store_name, state, ready_at, shop_order_items(id, store_id, chain_item_id, name, detail, image_path, price_cents, qty, confirmed_qty, refunded_qty, line_cents, replaces)), shop_swap_offers(id, item_id, name, detail, image_path, price_cents, qty, status, answer_by)";
const STATES = ["placing", "placed", "confirmed", "canceled", "expired"] as const, DELIVERY = ["waiting", "on_the_way", "delivered", "problem", "closed"] as const, STORE = ["waiting", "confirmed", "declined", "missed"] as const, OFFER = ["asked", "approved", "skipped", "expired"] as const;
export function readOrder(r: unknown): Order | null {
  if (!isRow(r)) return null;
  const id = text(r.id), state = STATES.find((s) => s === r.state), createdAt = text(r.created_at), itemsCents = num(r.items_cents), taxCents = num(r.tax_cents), deliveryCents = num(r.delivery_cents);
  if (!id || !state || !createdAt || itemsCents === null || taxCents === null || deliveryCents === null) return null;
  return {
    id, state, endReason: text(r.end_reason), delivery: DELIVERY.find((d) => d === r.delivery) ?? null, deliveredAt: text(r.delivered_at), createdAt, deliverOn: text(r.deliver_on), startedAt: text(r.ops_started_at), withLaundry: text(r.laundry_order_id), line1: text(r.line1), city: text(r.city),
    itemsCents, taxCents, deliveryCents, deliveryOffCents: num(r.delivery_off_cents) ?? 0, code: text(r.promo_code), bufferCents: num(r.buffer_cents) ?? 0, finalItemsCents: num(r.final_items_cents), finalTaxCents: num(r.final_tax_cents),
    stores: rows(r.shop_order_stores).flatMap((s) => { const sid = text(s.store_id); return sid ? [{ id: sid, name: text(s.store_name) ?? "Store", state: STORE.find((x) => x === s.state) ?? "waiting", ready: text(s.ready_at) !== null }] : []; }).sort((a, b) => a.name.localeCompare(b.name)),
    lines: rows(r.shop_order_stores).flatMap((s) => rows(s.shop_order_items)).flatMap((i) => {
      const lid = text(i.id), storeId = text(i.store_id), name = text(i.name), priceCents = num(i.price_cents), qty = num(i.qty);
      return lid && storeId && name && priceCents !== null && qty !== null ? [{ id: lid, storeId, itemId: text(i.chain_item_id), name, detail: text(i.detail), image: assetUrl(text(i.image_path)), priceCents, qty, bought: num(i.confirmed_qty), refunded: num(i.refunded_qty) ?? 0, lineCents: num(i.line_cents), replaces: text(i.replaces) }] : [];
    }).sort((a, b) => a.name.localeCompare(b.name)),
    offers: rows(r.shop_swap_offers).flatMap((o) => {
      const oid = text(o.id), itemId = text(o.item_id), name = text(o.name), priceCents = num(o.price_cents), qty = num(o.qty), status = OFFER.find((x) => x === o.status), answerBy = text(o.answer_by);
      return oid && itemId && name && priceCents !== null && qty !== null && status && answerBy ? [{ id: oid, itemId, name, detail: text(o.detail), image: assetUrl(text(o.image_path)), priceCents, qty, status, answerBy }] : [];
    }),
  };
}
/** Null when there's no such order. Undefined when it didn't load. */
export async function fetchOrder(id: string): Promise<{ order: Order; receipt: ReceiptLine[] } | null | undefined> {
  try {
    const [found, paid] = await Promise.all([supabase.from("shop_orders").select(COLUMNS).eq("id", id).eq("kind", "same_day").setHeader(...keep).maybeSingle(), supabase.rpc("shop_receipt", { p_order: id }).setHeader(...keep)]);
    if (found.error || paid.error) return undefined;
    if (!found.data) return null;
    const order = readOrder(found.data);
    if (!order) return undefined;
    return { order, receipt: rows(paid.data).flatMap((r) => { const cents = num(r.cents), status = text(r.status); return cents !== null && status && (r.kind === "payment" || r.kind === "refund") ? [{ kind: r.kind, status, cents }] : []; }) };
  } catch {
    return undefined;
  }
}
/** What they bought from stores on the same trip as this laundry order. An older server has none. Undefined when it didn't load. */
export async function fetchRidingWith(userId: string, laundryOrderId: string): Promise<string[] | undefined> {
  try {
    const { data, error, status } = await supabase.from("shop_orders").select("id").eq("user_id", userId).eq("laundry_order_id", laundryOrderId).eq("kind", "same_day").eq("state", "confirmed").order("created_at").setHeader(...keep);
    return error ? (status === 400 || status === 404 ? [] : undefined) : rows(data).flatMap((r) => text(r.id) ?? []);
  } catch {
    return undefined;
  }
}
/** Their latest. Only their own: an admin's session could read everyone's. An older server has none, and that's an empty list. */
export async function fetchOrders(userId: string): Promise<Order[] | undefined> {
  try {
    const { data, error, status } = await supabase.from("shop_orders").select(COLUMNS).eq("user_id", userId).eq("kind", "same_day").neq("state", "expired").order("created_at", { ascending: false }).limit(30).setHeader(...keep);
    if (error) return status === 400 || status === 404 ? [] : undefined;
    return rows(data).flatMap((r) => readOrder(r) ?? []);
  } catch {
    return undefined;
  }
}

const OFFLINE = "You're offline. That wasn't saved.";
/** Null when it's canceled. Otherwise, what to tell them. */
export async function cancelOrder(id: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("cancel_shop_order", { p_order: id });
    return !error ? null : error.hint === "packed" ? error.message : "That didn't cancel. Try again.";
  } catch {
    return OFFLINE;
  }
}
/** What the server settled on, which can be "expired" when they took too long. Or what went wrong. */
export async function answerOffer(id: string, yes: boolean): Promise<{ status: Offer["status"] } | { problem: string }> {
  try {
    const { data, error } = await supabase.rpc("answer_swap", { p_offer: id, p_yes: yes });
    const status = OFFER.find((x) => x === data);
    return error || !status ? { problem: "That didn't save. Try again." } : { status };
  } catch {
    return { problem: OFFLINE };
  }
}
export async function joinPharmacyList(): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("join_pharmacy_waitlist");
    return error ? "That didn't save. Try again." : null;
  } catch {
    return OFFLINE;
  }
}
/** The photo the driver took when this order got to the door. It's separate from any laundry photo. */
export async function fetchDoorPhoto(orderId: string): Promise<string | null> {
  try {
    const { data } = await supabase.rpc("shop_door_photo", { p_order: orderId });
    if (typeof data !== "string") return null;
    const signed = await supabase.storage.from("custody-photos").createSignedUrl(data, 3600);
    return signed.data?.signedUrl ?? null;
  } catch {
    return null;
  }
}

export interface Tracking { driver: string; vehicle: string | null; plate: string | null; pickedUp: boolean; ahead: number; etaMin: number | null; door: { lat: number; lng: number } | null; at: { lat: number; lng: number } | null }
const point = (v: unknown) => { const r = isRow(v) ? v : {}, lat = num(r.lat), lng = num(r.lng); return lat !== null && lng !== null ? { lat, lng } : null; };
export function readTracking(data: unknown): Tracking | null {
  if (!isRow(data)) return null;
  const driver = text(data.driver), ahead = num(data.stops_ahead), eta = typeof data.eta_min === "string" ? Number(data.eta_min) : num(data.eta_min);
  if (!driver || ahead === null) return null;
  return { driver, vehicle: text(data.vehicle), plate: text(data.plate), pickedUp: data.picked_up === true, ahead, etaMin: eta !== null && Number.isFinite(eta) ? eta : null, door: point(data.door), at: point(data.at) };
}
/** Null when nobody has it yet. Undefined when it didn't load. */
export async function fetchTracking(orderId: string): Promise<Tracking | null | undefined> {
  try {
    const { data, error } = await supabase.rpc("shop_tracking", { p_order: orderId });
    return error ? undefined : readTracking(data);
  } catch {
    return undefined;
  }
}

/** What they'll pay as it stands, or did pay. */
export const orderCents = (o: Order): number => (o.finalItemsCents ?? o.itemsCents) + (o.finalTaxCents ?? o.taxCents) + o.deliveryCents;
export const isMoving = (o: Order): boolean => o.state === "placing" || o.state === "placed" || (o.state === "confirmed" && (o.delivery === null || ["waiting", "on_the_way", "problem"].includes(o.delivery)));
