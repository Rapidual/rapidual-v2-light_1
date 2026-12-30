import { inBatches, type BranchHours, type RetailItemRow } from "@rapidual/shared";
import { supabase } from "@/lib/supabase";
import { assetUrl } from "@/sameday/data";

/** Ops and the catalog for Same-Day Stores. The database refuses anyone but an admin, and refuses to let anything be bought before the money's held. */
export interface OpsItem { id: string; name: string; detail: string | null; image: string | null; priceCents: number; qty: number; bought: number | null; refunded: number; lineCents: number | null; replaces: string | null; sku: string | null; url: string | null; offer: "asked" | "approved" | "skipped" | "expired" | null }
export interface OpsStore { id: string; chainId: string; name: string; logo: string | null; branch: string; state: "waiting" | "confirmed" | "declined" | "missed"; roomCents: number | null; clearedCents: number | null; receiptCents: number | null; pickupNumber: string | null; pickupName: string | null; ready: boolean; items: OpsItem[] }
export interface OpsOrder {
  id: string; state: "placed" | "confirmed" | "canceled"; delivery: string | null; placedAt: string; startBy: string | null; startedAt: string | null; mine: boolean; deliverOn: string; withLaundry: boolean;
  customer: string | null; phone: string | null; address: string; note: string | null; gateCode: string | null; handoff: string | null;
  heldCents: number; paidCents: number; refundedCents: number; deliveryCents: number; payment: string; liveMoney: boolean; failure: string | null; driver: string | null; stores: OpsStore[];
}
export interface AdminItem { id: string; sku: string; name: string; detail: string | null; priceCents: number; image: string | null; /** Why its photo couldn't be copied. */ photoProblem: string | null; status: "draft" | "live" | "hidden"; category: string }
/** both: a map has the store there and the Census has the address there. map or address: only one does. store: the retailer's own page. search: our own lookup. */
export type Placed = "both" | "map" | "address" | "store" | "search";
export interface AdminBranch { id: string; line1: string; city: string; zip: string; phone: string | null; live: boolean; confirmed: boolean; source: string | null; hours: BranchHours[]; chainId: string; lat: number; lng: number; /** How we know where it is. Null when nobody has said, or the server is older. */ placed: Placed | null; pickup: string | null; /** The day each line was checked. */ checked: Partial<Record<Check, string>> }
export type Check = "place" | "hours" | "pickup"
export interface AdminChain { id: string; name: string; logo: string | null; status: "draft" | "live" | "paused"; /** Can go on sale. The rest are loaded and waiting. */ launch: boolean; items: number; itemsLive: number; branches: number; branchesLive: number }

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const OFFLINE = "You're offline. That didn't save.";
/** The database's own words when it has them for us. */
const words = (error: { hint?: string | null; message: string }): string => (error.hint === "said" ? error.message : "That didn't save. Try again.");
/** Null when it worked. Otherwise what went wrong. */
async function run(name: string, args: Row): Promise<string | null> {
  try {
    const { error } = await supabase.rpc(name, args);
    return error ? words(error) : null;
  } catch {
    return OFFLINE;
  }
}

export function readQueue(d: unknown): { waiting: number; orders: OpsOrder[] } | null {
  if (!isRow(d)) return null;
  return {
    waiting: num(d.waiting_for_payment) ?? 0,
    orders: rows(d.orders).flatMap((o) => {
      const id = text(o.id), state = text(o.state), placedAt = text(o.placed_at), held = num(o.held_cents);
      if (!id || !placedAt || held === null || (state !== "placed" && state !== "confirmed" && state !== "canceled")) return [];
      return [{
        id, state, delivery: text(o.delivery), placedAt, startBy: text(o.start_by), startedAt: text(o.started_at), mine: o.mine === true, deliverOn: text(o.deliver_on) ?? "", withLaundry: o.with_laundry === true,
        customer: text(o.customer), phone: text(o.phone), address: text(o.address) ?? "", note: text(o.note), gateCode: text(o.gate_code), handoff: text(o.handoff),
        heldCents: held, paidCents: num(o.paid_cents) ?? 0, refundedCents: num(o.refunded_cents) ?? 0, deliveryCents: num(o.delivery_cents) ?? 0, payment: text(o.payment) ?? "", liveMoney: o.live_money === true, failure: text(o.failure), driver: text(o.driver),
        stores: rows(o.stores).map((s) => ({
          id: text(s.id) ?? "", chainId: text(s.chain_id) ?? "", name: text(s.name) ?? "", logo: assetUrl(text(s.logo_path)), branch: text(s.branch) ?? "", state: (text(s.state) ?? "waiting") as OpsStore["state"], roomCents: num(s.room_cents), clearedCents: num(s.cleared_cents), receiptCents: num(s.receipt_cents),
          pickupNumber: text(s.pickup_number), pickupName: text(s.pickup_name), ready: s.ready_at !== null && s.ready_at !== undefined,
          items: rows(s.items).map((i) => ({ id: text(i.id) ?? "", name: text(i.name) ?? "", detail: text(i.detail), image: assetUrl(text(i.image_path)), priceCents: num(i.price_cents) ?? 0, qty: num(i.qty) ?? 0, bought: num(i.confirmed), refunded: num(i.refunded) ?? 0, lineCents: num(i.line_cents), replaces: text(i.replaces), sku: text(i.sku), url: text(i.url), offer: text(i.offer) as OpsItem["offer"] })),
        })),
      }];
    }),
  };
}
export async function fetchQueue(): Promise<{ waiting: number; orders: OpsOrder[] } | null> {
  try {
    const { data, error } = await supabase.rpc("same_day_queue");
    return error ? null : readQueue(data);
  } catch {
    return null;
  }
}
export const startOrder = (id: string) => run("ops_start_same_day", { p_order: id });
export const cancelForThem = (id: string) => run("ops_cancel_same_day", { p_order: id });
export const markReady = (order: string, store: string) => run("ops_ready_same_day", { p_order: order, p_store: store });
export const offerSwap = (item: string, instead: string, priceCents: number, qty: number) => run("ops_offer_swap", { p_item: item, p_instead: instead, p_price_cents: priceCents, p_qty: qty });
export const clearTotal = (order: string, store: string, cents: number) => run("ops_clear_total", { p_order: order, p_store: store, p_total_cents: cents });
export interface Receipt { lines: { id: string; qty: number; cents: number }[]; taxCents: number; totalCents: number; number: string; name: string; path: string | null }
export const logReceipt = (order: string, store: string, r: Receipt) => run("ops_log_receipt", { p_order: order, p_store: store, p_lines: r.lines, p_tax_cents: r.taxCents, p_total_cents: r.totalCents, p_pickup_number: r.number, p_pickup_name: r.name, p_receipt_path: r.path });
export async function refundItems(order: string, items: { id: string; qty: number }[], note: string): Promise<{ cents: number } | { problem: string }> {
  try {
    const { data, error } = await supabase.rpc("refund_same_day_items", { p_order: order, p_items: items, p_note: note });
    return error || typeof data !== "number" ? { problem: "That didn't go through. Nothing was refunded. Try again." } : { cents: data };
  } catch {
    return { problem: OFFLINE };
  }
}

// ── The catalog ──
export async function fetchChains(): Promise<AdminChain[] | null> {
  try {
    const [chains, items, branches] = await Promise.all([
      supabase.from("chains").select("id, name, logo_path, status, launch").order("sort"), supabase.from("chain_items").select("chain_id, status").limit(10_000), supabase.from("stores").select("chain_id, status").not("chain_id", "is", null).limit(1000),
    ]);
    if (chains.error || items.error || branches.error) return null;
    const count = (list: unknown, id: string, live: boolean) => rows(list).filter((r) => r.chain_id === id && (!live || r.status === "live")).length;
    return rows(chains.data).flatMap((c) => {
      const id = text(c.id), name = text(c.name), status = text(c.status);
      return id && name && (status === "draft" || status === "live" || status === "paused") ? [{ id, name, status, launch: c.launch === true, logo: assetUrl(text(c.logo_path)), items: count(items.data, id, false), itemsLive: count(items.data, id, true), branches: count(branches.data, id, false), branchesLive: count(branches.data, id, true) }] : [];
    });
  } catch {
    return null;
  }
}
export async function fetchItems(chain: string, liveOnly = false): Promise<AdminItem[] | null> {
  try {
    const ask = supabase.from("chain_items").select("id, sku, name, detail, category, price_cents, image_path, image_problem, status").eq("chain_id", chain);
    const { data, error } = await (liveOnly ? ask.eq("status", "live") : ask).order("name").limit(1000);
    if (error) return null;
    return rows(data).flatMap((i) => { const id = text(i.id), sku = text(i.sku), name = text(i.name), price = num(i.price_cents), status = text(i.status); return id && sku && name && price !== null && (status === "draft" || status === "live" || status === "hidden") ? [{ id, sku, name, detail: text(i.detail), priceCents: price, image: assetUrl(text(i.image_path)), photoProblem: text(i.image_problem), category: text(i.category) ?? "", status }] : []; });
  } catch {
    return null;
  }
}
/** One retailer's, or every one there is. */
export async function fetchBranches(chain: string | null): Promise<AdminBranch[] | null> {
  try {
    const ask = supabase.from("stores").select("*, store_hours(weekday, opens, closes)");
    const { data, error } = await (chain ? ask.eq("chain_id", chain) : ask.not("chain_id", "is", null)).order("city").order("line1").limit(1000);
    if (error) return null;
    return rows(data).flatMap((s) => { const id = text(s.id); return id ? [{ id, chainId: text(s.chain_id) ?? "", lat: num(s.lat) ?? 0, lng: num(s.lng) ?? 0, placed: (["both", "map", "address", "store", "search"] as const).find((p) => p === s.placed) ?? null, pickup: text(s.pickup_notes), checked: isRow(s.checked) ? s.checked as AdminBranch["checked"] : {}, line1: text(s.line1) ?? "", city: text(s.city) ?? "", zip: text(s.zip) ?? "", phone: text(s.phone), live: s.status === "live", confirmed: text(s.confirmed_at) !== null, source: text(s.source_url), hours: rows(s.store_hours).map((h) => ({ weekday: num(h.weekday) ?? 0, opens: (text(h.opens) ?? "").slice(0, 5), closes: (text(h.closes) ?? "").slice(0, 5) })).sort((a, b) => a.weekday - b.weekday) }] : []; });
  } catch {
    return null;
  }
}
export const setChain = (id: string, status: AdminChain["status"], logoPath: string | null = null) => run("set_chain", { p_chain: id, p_status: status, p_logo_path: logoPath });
export const setItem = (id: string, status: AdminItem["status"], imagePath: string | null = null) => run("set_chain_item", { p_item: id, p_status: status, p_image_path: imagePath });
export const confirmBranch = (id: string, on: boolean) => run("confirm_branch", { p_store: id, p_on: on });
export const saveBranch = (b: { chain: string; line1: string; city: string; zip: string; phone: string | null; hours: BranchHours[]; pickup: string | null; source: string | null }, at: { lat: number; lng: number }) =>
  run("save_branch", { p_chain: b.chain, p_line1: b.line1, p_city: b.city, p_zip: b.zip, p_lat: at.lat, p_lng: at.lng, p_hours: b.hours, p_phone: b.phone, p_source: b.source, p_pickup: b.pickup });
/** Where each one's place came from, once for the whole file. An older server doesn't keep it, and nothing depends on it. */
export const notePlaces = (list: readonly { chain: string; line1: string; zip: string; placed: Placed }[]) => run("note_branch_places", { p_rows: [...list] });
export const checkBranch = (id: string, what: Check, on: boolean) => run("check_branch", { p_store: id, p_what: what, p_on: on });
export const editBranch = (id: string, change: { hours?: BranchHours[]; pickup?: string }) => run("edit_branch", { p_store: id, p_hours: change.hours ?? null, p_pickup: change.pickup ?? null });
export const setLaunch = (id: string, on: boolean) => run("set_chain_launch", { p_chain: id, p_on: on });
export async function saveItems(chain: string, items: readonly RetailItemRow[]): Promise<string | null> {
  for (const batch of inBatches(items)) {
    const problem = await run("save_chain_items", { p_chain: chain, p_rows: batch.map(({ image, ...row }) => ({ ...row, image_url: image?.startsWith("https://") ? image : null })) });
    if (problem) return problem;
  }
  return null;
}

/** Which lines of a file we won't sell, and why. By the line's place in `items`. Null when it couldn't be checked. */
export async function reviewItems(chain: string, items: readonly RetailItemRow[]): Promise<Map<number, string> | null> {
  const out = new Map<number, string>();
  try {
    for (const [n, batch] of inBatches(items).entries()) {
      const { data, error } = await supabase.rpc("review_chain_items", { p_chain: chain, p_rows: batch.map((r) => ({ name: r.name, detail: r.detail, category: r.category, path: r.path, weight_lb: r.weight_lb })) });
      if (error) return null;
      for (const r of rows(data)) { const i = num(r.i), reason = text(r.reason); if (i !== null && reason) out.set(n * 500 + i, reason); }
    }
    return out;
  } catch {
    return null;
  }
}
/** Copies the next few photos into our storage. `left` is how many are still waiting. */
export async function copyPhotos(chain: string): Promise<{ added: number; failed: number; left: number } | null> {
  try {
    const { data, error } = await supabase.functions.invoke("copy-item-photos", { body: { chain } });
    const d: unknown = data;
    return !error && isRow(d) && d.ok === true ? { added: num(d.added) ?? 0, failed: num(d.failed) ?? 0, left: num(d.left) ?? 0 } : null;
  } catch {
    return null;
  }
}
/** Puts them on sale. How many went up, or what went wrong. */
export async function publishItems(chain: string, ids: readonly string[]): Promise<{ count: number } | { problem: string }> {
  try {
    const { data, error } = await supabase.rpc("publish_chain_items", { p_chain: chain, p_items: ids });
    return error || typeof data !== "number" ? { problem: "That didn't save. Try again." } : { count: data };
  } catch {
    return { problem: OFFLINE };
  }
}

// ── How it's going ──
export interface Numbers { realMoney: boolean; get: (key: string) => number | null; byChain: { id: string; orders: number; cents: number; out: number }[] }
export async function fetchNumbers(from: string, to: string): Promise<Numbers | null> {
  try {
    const { data, error } = await supabase.rpc("same_day_numbers", { p_from: from, p_to: to });
    const d: unknown = data;
    if (error || !isRow(d)) return null;
    return { realMoney: d.real_money === true, get: (key) => num(d[key]), byChain: rows(d.by_chain).flatMap((c) => { const id = text(c.id); return id ? [{ id, orders: num(c.orders) ?? 0, cents: num(c.cents) ?? 0, out: num(c.out) ?? 0 }] : []; }) };
  } catch {
    return null;
  }
}
