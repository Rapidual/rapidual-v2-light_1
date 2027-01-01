import { ask, tell } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";
import { OFFLINE, type OpsItem, type OpsOrder, type OpsStore } from "./data";
import { saidWhy } from "@/lib/saidWhy";
import { supabase } from "@/lib/supabase";

const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const time = (v: unknown): number | null => { const t = typeof v === "string" ? Date.parse(v) : Number.NaN; return Number.isNaN(t) ? null : t; };

export interface Board { on: boolean; /** How far this phone's clock is from the server's. */ skew: number; orders: Record<string, { deliverBy: number; buyer: string | null }>; /** Questions out to customers, by item. */ asked: Record<string, { name: string; answerBy: number }>; found: ReadonlySet<string> }
export function readBoard(v: unknown, now = Date.now()): Board | null {
  if (!isRow(v) || typeof v.on !== "boolean") return null;
  if (!v.on) return { on: false, skew: 0, orders: {}, asked: {}, found: new Set() };
  const server = time(v.now);
  if (server === null || !isRow(v.orders) || !isRow(v.asked)) return null;
  const orders: Board["orders"] = {}, asked: Board["asked"] = {};
  for (const [id, o] of Object.entries(v.orders)) { const by = isRow(o) ? time(o.deliver_by) : null; if (by !== null && isRow(o)) orders[id] = { deliverBy: by, buyer: text(o.buyer) }; }
  for (const [id, a] of Object.entries(v.asked)) { const by = isRow(a) ? time(a.answer_by) : null; if (by !== null && isRow(a)) asked[id] = { answerBy: by, name: text(a.name) ?? "" }; }
  return { on: true, skew: server - now, orders, asked, found: new Set((Array.isArray(v.found) ? v.found : []).filter((x): x is string => typeof x === "string")) };
}
export const fetchBoard = () => ask("buying_board", readBoard);

export interface ShelfLine { order: OpsOrder; item: OpsItem }
/** One thing to find, however many orders want it. */
export interface Shelf { key: string; name: string; detail: string | null; image: string | null; sku: string | null; url: string | null; priceCents: number; qty: number; lines: ShelfLine[]; state: "look" | "found" | "asked" | "out"; /** When the first question runs out. */ answerBy: number | null }
export interface Leg { order: OpsOrder; store: OpsStore; due: number; /** What that time is. */ what: "start" | "deliver" }
/** One branch, one delivery window. Test orders never share a run with real money. */
export interface Run { key: string; store: OpsStore; day: string; by: number; live: boolean; due: number; legs: Leg[]; shelf: Shelf[]; toStart: string[] }

/** Still wanted: not skipped, not swapped away, and a swap they said yes to. */
const wanted = (i: OpsItem) => i.replaces !== null || i.offer === null || i.offer === "asked";
export function runsOf(orders: readonly OpsOrder[], board: Board): Run[] {
  const runs = new Map<string, Run>();
  for (const order of orders) {
    const info = board.orders[order.id];
    // Money held, and still to buy. Anything else is in the list by order.
    if (order.state !== "placed" || !info) continue;
    const start = order.startedAt === null && order.startBy ? Date.parse(order.startBy) : null;
    const due = start !== null ? Math.min(start, info.deliverBy) : info.deliverBy;
    for (const store of order.stores) {
      if (store.state !== "waiting") continue;
      const key = `${store.id}|${order.deliverOn}|${info.deliverBy}|${order.liveMoney}`;
      const run = runs.get(key) ?? { key, store, day: order.deliverOn, by: info.deliverBy, live: order.liveMoney, due, legs: [], shelf: [], toStart: [] };
      run.legs.push({ order, store, due, what: start !== null && start <= info.deliverBy ? "start" : "deliver" });
      if (order.startedAt === null) run.toStart.push(order.id);
      run.due = Math.min(run.due, due);
      runs.set(key, run);
    }
  }
  for (const run of runs.values()) {
    run.legs.sort((a, b) => a.due - b.due || a.order.id.localeCompare(b.order.id));
    const shelf = new Map<string, ShelfLine[]>();
    for (const { order, store } of run.legs) for (const item of store.items) if (wanted(item)) { const key = item.sku ?? item.name; shelf.set(key, [...(shelf.get(key) ?? []), { order, item }]); }
    run.shelf = [...shelf].map(([key, lines]): Shelf => {
      const first = lines[0]!.item, waits = lines.flatMap((l) => (l.item.offer === "asked" ? [board.asked[l.item.id]?.answerBy ?? null] : []));
      const state = waits.length > 0 ? "asked" : lines.every((l) => board.found.has(l.item.id)) ? "found" : "look";
      return { key, name: first.name, detail: first.detail, image: first.image, sku: first.sku, url: first.url, priceCents: first.priceCents, qty: lines.reduce((n, l) => n + l.item.qty, 0), lines, state, answerBy: waits.reduce<number | null>((a, b) => (b === null ? a : a === null ? b : Math.min(a, b)), null) };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }
  return [...runs.values()].sort((a, b) => a.due - b.due || a.store.name.localeCompare(b.store.name) || a.key.localeCompare(b.key));
}

/** "12:05" left, counting down. Zero once it's over. */
export const countdown = (until: number, now: number): string => { const s = Math.max(0, Math.ceil((until - now) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** How a receipt compares, in words. Null when there's nothing to say. */
export function variance(typedCents: number | null, linesCents: number | null, clearedCents: number | null): { ok: boolean; says: string } | null {
  if (typedCents === null || linesCents === null) return null;
  const usd = (c: number) => `$${(Math.abs(c) / 100).toFixed(2)}`;
  if (typedCents !== linesCents) return { ok: false, says: `The prices and tax come to ${usd(linesCents)}. The receipt says ${usd(typedCents)}. Find the ${usd(typedCents - linesCents)}.` };
  if (clearedCents !== null && typedCents !== clearedCents) return { ok: true, says: `It adds up. ${usd(typedCents - clearedCents)} ${typedCents > clearedCents ? "more" : "less"} than the total you checked.` };
  return { ok: true, says: "It adds up, and matches the total you checked." };
}

export interface Tried { done: number; skipped: { code: string; why: string }[] }
async function several(name: string, args: Record<string, unknown>, count: string): Promise<Tried | { problem: string }> {
  try {
    const { data, error } = await supabase.rpc(name, args);
    if (error) return { problem: saidWhy(error) };
    if (!isRow(data) || typeof data[count] !== "number") return { problem: "That didn't save. Try again." };
    return { done: data[count], skipped: (Array.isArray(data.skipped) ? data.skipped : []).filter(isRow).flatMap((s) => { const code = text(s.code), why = text(s.why); return code && why ? [{ code, why }] : []; }) };
  } catch {
    return { problem: OFFLINE };
  }
}
export const startRun = (orders: readonly string[]) => several("start_run", { p_orders: [...orders] }, "started");
export const offerAll = (items: readonly string[], instead: string, cents: number) => several("offer_swap_all", { p_items: [...items], p_instead: instead, p_price_cents: cents }, "asked");
export const markFound = (items: readonly string[], found: boolean) => tell("mark_found", { p_items: [...items], p_found: found });
/** Null when every one went. Otherwise which didn't, and why. */
export const leftOut = (t: Tried | { problem: string }): string | null => ("problem" in t ? t.problem : t.skipped.length === 0 ? null : t.skipped.map((s) => `${s.code}: ${s.why}`).join("\n"));
