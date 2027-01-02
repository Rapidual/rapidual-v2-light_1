import type { StopKind } from "@rapidual/shared";
import { REPORT_ISSUE_LABEL, isReportIssue } from "@rapidual/shared";
import { supabase } from "@/lib/supabase";
import { saidWhy } from "@/lib/saidWhy";

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const time = (v: unknown): number | null => { const t = typeof v === "string" ? Date.parse(v) : Number.NaN; return Number.isNaN(t) ? null : t; };

export interface RoomStop { id: string; kind: StopKind; onWay: boolean; name: string; address: string; date: string; due: number | null; eta: number | null; orderId: string | null; shopOrderId: string | null; driverId: string | null; driver: string | null; phone: string | null; here: number | null; onDemand: boolean; /** For a return: every bag is clean. */ ready: boolean | null }
export interface ToBuy { id: string; name: string; stores: string; due: number | null; started: boolean; phone: string | null }
export interface Given { cents: number; reason: string; status: string; by: string | null }
export interface Report { id: string; alert: boolean; title: string; details: string | null; photo: string | null; at: string; orderId: string | null; shopOrderId: string | null; name: string; phone: string | null; ownForm: boolean; refundableCents: number; refunds: Given[] }
export interface Room { on: boolean; /** How far this phone's clock is from the server's. */ skew: number; amberMinutes: number; stops: RoomStop[]; toBuy: ToBuy[]; reports: Report[] }

const ALERT: Record<string, string> = { late_stop: "A stop is late", stuck_driver: "A driver may be stuck", failed_payment: "A payment failed", refund_mismatch: "A refund doesn't add up", low_rating: "A low rating", plant_flag: "WashHQ flagged a bag", missing_bag: "WashHQ can't find a bag" };
export function readRoom(v: unknown, now = Date.now()): Room | null {
  if (!isRow(v) || typeof v.on !== "boolean") return null;
  if (!v.on) return { on: false, skew: 0, amberMinutes: 45, stops: [], toBuy: [], reports: [] };
  const server = time(v.now);
  if (server === null || !Array.isArray(v.stops) || !Array.isArray(v.reports)) return null;
  return {
    on: true, skew: server - now, amberMinutes: num(v.amber_minutes) ?? 45,
    stops: rows(v.stops).flatMap((s): RoomStop[] => { const id = text(s.id), date = text(s.date); return id && date ? [{ id, date, kind: s.kind as StopKind, onWay: s.status === "enroute", name: text(s.name) ?? "Stop", address: text(s.address) ?? "", due: time(s.due_at), eta: time(s.eta_at), orderId: text(s.order_id), shopOrderId: text(s.shop_order_id), driverId: text(s.driver_id), driver: text(s.driver), phone: text(s.phone), here: time(s.arrived_at), onDemand: s.on_demand === true, ready: typeof s.ready === "boolean" ? s.ready : null }] : []; }),
    toBuy: rows(v.to_buy).flatMap((o): ToBuy[] => { const id = text(o.id); return id ? [{ id, name: text(o.name) ?? "Customer", stores: text(o.stores) ?? "Store", due: time(o.due_at), started: o.started === true, phone: text(o.phone) }] : []; }),
    reports: rows(v.reports).flatMap((r): Report[] => {
      const id = text(r.id), at = text(r.at), kind = text(r.kind) ?? "other", alert = r.source === "alert";
      return id && at ? [{ id, at, alert, title: alert ? ALERT[kind] ?? "Something needs a look" : REPORT_ISSUE_LABEL[isReportIssue(kind) ? kind : "other"], details: text(r.details), photo: text(r.photo_path), orderId: text(r.order_id), shopOrderId: text(r.shop_order_id), name: text(r.name) ?? "Customer", phone: text(r.phone), ownForm: r.own_form === true, refundableCents: num(r.refundable_cents) ?? 0,
        refunds: rows(r.refunds).flatMap((f): Given[] => { const c = num(f.cents); return c === null ? [] : [{ cents: c, reason: text(f.reason) ?? "other", status: text(f.status) ?? "", by: text(f.by) }]; }) }] : [];
    }),
  };
}
/** "old" when the server doesn't have it. Null when it didn't load. */
export async function fetchRoom(): Promise<Room | "old" | null> {
  try {
    const { data, error, status } = await supabase.rpc("ops_room");
    return error ? (status === 404 ? "old" : null) : readRoom(data);
  } catch {
    return null;
  }
}
export async function refundStore(r: { orderId: string; cents: number; reason: string; note: string; requestId: string }): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("refund_same_day_amount", { p_order: r.orderId, p_cents: r.cents, p_reason: r.reason, p_note: r.note, p_request: r.requestId });
    return error ? saidWhy(error) : null;
  } catch {
    return "You're offline. Try again. A refund can't be sent twice.";
  }
}

export type Risk = "late" | "soon" | "fine";
const span = (minutes: number): string => { const m = Math.max(1, Math.round(minutes)), h = Math.floor(m / 60); return h === 0 ? `${m} min` : h > 23 ? `${Math.floor(h / 24)} ${h < 48 ? "day" : "days"}` : m % 60 === 0 ? `${h} hr` : `${h} hr ${m % 60} min`; };
/** How it's going against the time it's due. Late is late, or an arrival time that would be. */
export function clockOf(x: { due: number | null; eta?: number | null }, now: number, amberMinutes: number): { risk: Risk; says: string } {
  if (x.due === null) return { risk: "fine", says: "No set time" };
  const left = (x.due - now) / 60_000, over = x.eta ? (x.eta - x.due) / 60_000 : 0;
  if (left < 0) return { risk: "late", says: `${span(-left)} late` };
  if (over > 1) return { risk: "late", says: `On course to be ${span(over)} late` };
  return { risk: left <= amberMinutes ? "soon" : "fine", says: `${span(left)} left` };
}
const ORDER: Record<Risk, number> = { late: 0, soon: 1, fine: 2 };
/** What needs someone first: late, then soon, then by when it's due. */
export const byRisk = <T extends { due: number | null; eta?: number | null }>(list: readonly T[], now: number, amber: number): T[] =>
  [...list].sort((a, b) => ORDER[clockOf(a, now, amber).risk] - ORDER[clockOf(b, now, amber).risk] || (a.due ?? Infinity) - (b.due ?? Infinity));
