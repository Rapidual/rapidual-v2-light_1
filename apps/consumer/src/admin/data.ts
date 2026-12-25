import * as Crypto from "expo-crypto";
import type { StopKind } from "@rapidual/shared";
import type { RouteStopStatus } from "@rapidual/utils";
import { withTimeout } from "@rapidual/utils";
import { supabase } from "@/lib/supabase";
import { saidWhy } from "@/lib/saidWhy";

/**
 * What the admin console reads and does. Each reader gives null when the answer can't be
 * trusted, and a single missing number stays null, so a screen shows a dash and never a zero.
 */
type Row = Record<string, unknown>;
const row = (v: unknown): Row => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : {});
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.map(row) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};
const count = (v: unknown): number => num(v) ?? 0;

const ask = async (name: string, args: Row = {}): Promise<{ data: unknown } | null> => {
  try {
    const { data, error } = await supabase.rpc(name, args);
    return error ? null : { data };
  } catch {
    return null;
  }
};
/** Null when it saved, or what to show. */
const save = async (name: string, args: Row): Promise<string | null> => {
  try {
    const { error } = await supabase.rpc(name, args);
    return error ? saidWhy(error) : null;
  } catch {
    return "You're offline. That wasn't saved.";
  }
};

/** An older server doesn't have it, and that's the same as off. */
export const consoleOn = async (): Promise<boolean> => (await ask("admin_console"))?.data === true;

// ── Today ──
export interface BoardStop { id: string; kind: StopKind; status: RouteStopStatus; name: string; address: string; lat: number | null; lng: number | null; etaMin: number | null; doneAt: string | null; onTime: boolean | null }
export interface BoardDriver {
  id: string; name: string; phone: string | null; online: boolean; since: string | null;
  /** How long they've been on shift this day. */
  minutes: number;
  at: { lat: number; lng: number; seenAt: string } | null;
  /** The engine's distance for the day. Null until it has planned one. */
  /** Miles the engine has left for them, with the drive back to WashHQ. Null with no plan, or nothing left. */
  milesLeft: number | null;
  done: number; problems: number; timed: number; onTime: number;
  stops: BoardStop[];
}
export interface Board { date: string; unassigned: number; placeholderWashHq: boolean; drivers: BoardDriver[] }

export const METERS_PER_MILE = 1609.344;

export function readBoard(data: unknown): Board | null {
  const r = row(data);
  const date = text(r.date);
  if (!date || !Array.isArray(r.drivers)) return null;
  return {
    date, unassigned: count(r.unassigned), placeholderWashHq: row(r.washhq).placeholder !== false,
    drivers: rows(r.drivers).flatMap((d) => {
      const id = text(d.id);
      if (!id) return [];
      const at = row(d.at), lat = num(at.lat), lng = num(at.lng), seenAt = text(at.seen_at), meters = num(d.meters_left);
      return [{
        id, name: text(d.name) ?? "No name", phone: text(d.phone), online: d.online === true, since: text(d.since), minutes: count(d.minutes),
        at: lat !== null && lng !== null && seenAt ? { lat, lng, seenAt } : null, milesLeft: meters === null ? null : meters / METERS_PER_MILE,
        done: count(d.done), problems: count(d.problems), timed: count(d.timed), onTime: count(d.on_time),
        stops: rows(d.stops).flatMap((s): BoardStop[] => {
          const sid = text(s.id);
          return sid ? [{ id: sid, kind: s.kind as StopKind, status: s.status as RouteStopStatus, name: text(s.name) ?? "Stop", address: text(s.address) ?? "", lat: num(s.lat), lng: num(s.lng), etaMin: num(s.eta_min), doneAt: text(s.done_at), onTime: typeof s.on_time === "boolean" ? s.on_time : null }] : [];
        }),
      }];
    }),
  };
}
export const fetchBoard = async (): Promise<Board | null> => { const a = await ask("admin_live_board"); return a ? readBoard(a.data) : null; };

/** Under a quarter of an hour, one stop would read as "8 an hour". */
export const stopsPerHour = (d: { done: number; minutes: number }): number | null => (d.minutes < 15 ? null : d.done / (d.minutes / 60));

// ── Each day ──
export interface Day { day: string; booked: number; newCustomers: number; pickups: number; returns: number; storeDrops: number; problems: number; bags: number; chargedCents: number; refundedCents: number; timed: number; onTime: number; shiftMinutes: number; reports: number }
export function readDays(data: unknown): Day[] | null {
  if (!Array.isArray(data)) return null;
  return rows(data).flatMap((d) => {
    const day = text(d.day);
    return day ? [{ day, booked: count(d.booked), newCustomers: count(d.new_customers), pickups: count(d.pickups), returns: count(d.returns), storeDrops: count(d.store_drops), problems: count(d.problems), bags: count(d.bags), chargedCents: count(d.charged_cents), refundedCents: count(d.refunded_cents), timed: count(d.timed), onTime: count(d.on_time), shiftMinutes: count(d.shift_minutes), reports: count(d.reports) }] : [];
  });
}
export const fetchDays = async (days: number): Promise<Day[] | null> => { const a = await ask("admin_daily", { p_days: days }); return a ? readDays(a.data) : null; };

// ── Replay ──
export interface Report { miles: number; stops: number; hours: number; stopsPerHour: number; /** Null when no stop had a promised time. */ onTimePct: number | null; untimed: number }
export interface Replay { date: string; stops: number; milesSaved: number; optimized: Report; dispatched: Report }
export type ReplayAnswer = { status: "ready"; replay: Replay } | { status: "empty" } | { status: "missing" } | { status: "error" };

function readReport(v: unknown): Report | null {
  const r = row(v), miles = num(r.miles), stops = num(r.stops), hours = num(r.hours), perHour = num(r.stopsPerHour);
  return miles === null || stops === null || hours === null || perHour === null ? null : { miles, stops, hours, stopsPerHour: perHour, onTimePct: num(r.onTimePct), untimed: count(r.untimedStops) };
}
/** The engine can answer with its practice day. That's never shown: it isn't a day that happened. */
export function readReplay(data: unknown): ReplayAnswer {
  const r = row(data);
  if (r.fixture === true || r.source === "fixture") return { status: "empty" };
  const optimized = readReport(r.optimized), dispatched = readReport(r.naive), date = text(r.serviceDate);
  if (!optimized || !dispatched || !date) return { status: "error" };
  if (optimized.stops === 0) return { status: "empty" };
  return { status: "ready", replay: { date, stops: optimized.stops, milesSaved: num(r.milesSaved) ?? dispatched.miles - optimized.miles, optimized, dispatched } };
}
export async function fetchReplay(day: string): Promise<ReplayAnswer> {
  try {
    const { data, error } = await withTimeout(supabase.functions.invoke("replay-route-day", { body: { service_date: day } }), 30_000);
    if (!error) return readReplay(data);
    return (error as { context?: { status?: number } }).context?.status === 404 ? { status: "missing" } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

// ── Orders ──
export type OrderList = "open" | "unpaid" | "reports" | "all";
export interface OrderRow { id: string; customer: string | null; phone: string | null; city: string | null; stage: string; scheduledFor: string | null; createdAt: string; bags: number | null; counted: boolean; amountCents: number | null; paid: boolean; paymentStatus: string; refundedCents: number; openReports: number; driver: string | null }
export const PAGE = 30;
/** The number a customer sees on their receipt. */
export const orderNumber = (id: string): string => `#${id.slice(-4).toUpperCase()}`;

export async function fetchOrders(search: string, show: OrderList, before: string | null): Promise<OrderRow[] | null> {
  const a = await ask("admin_orders", { p_search: search.trim() || null, p_show: show, p_before: before, p_limit: PAGE });
  return a && Array.isArray(a.data) ? rows(a.data).flatMap((o) => {
    const id = text(o.id), createdAt = text(o.created_at);
    return id && createdAt ? [{ id, createdAt, customer: text(o.customer), phone: text(o.phone), city: text(o.city), stage: text(o.stage) ?? "scheduled", scheduledFor: text(o.scheduled_for), bags: num(o.bags), counted: o.counted === true, amountCents: num(o.amount_cents), paid: o.paid === true, paymentStatus: text(o.payment_status) ?? "", refundedCents: count(o.refunded_cents), openReports: count(o.open_reports), driver: text(o.driver) }] : [];
  }) : null;
}

export type RefundReason = "quality" | "damage" | "late" | "other";
export interface OrderRefund { requestId: string | null; reason: string; note: string | null; cents: number; status: "new" | "pending" | "succeeded" | "failed"; failure: string | null; by: string | null; at: string }
export interface OrderStop { id: string; kind: StopKind; date: string; status: RouteStopStatus; driver: string | null; driverPhone: string | null; doneAt: string | null; exception: string | null; exceptionNote: string | null; photo: string | null }
export interface OrderDetail {
  id: string; customer: string | null; phone: string | null; address: string | null; stage: string; createdAt: string; scheduledFor: string | null; onDemand: boolean;
  bagsBooked: number | null; bags: number | null; countedAt: string | null; notes: string | null;
  amountCents: number | null; paid: boolean; paymentStatus: string; paymentFailedAt: string | null; promoCode: string | null; tipCents: number; tipStatus: string; refundableCents: number;
  stops: OrderStop[]; bagList: { tag: string; custody: string; at: string | null }[]; reports: { id: string; issue: string; details: string | null; status: string; at: string }[]; refunds: OrderRefund[];
}
export function readOrder(data: unknown): OrderDetail | null {
  const o = row(data), id = text(o.id), createdAt = text(o.created_at);
  if (!id || !createdAt) return null;
  return {
    id, createdAt, customer: text(o.customer), phone: text(o.phone), address: text(o.address), stage: text(o.stage) ?? "scheduled", scheduledFor: text(o.scheduled_for), onDemand: o.on_demand === true,
    bagsBooked: num(o.bags_booked), bags: num(o.bags), countedAt: text(o.counted_at), notes: text(row(o.preferences).notes),
    amountCents: num(o.amount_cents), paid: o.paid === true, paymentStatus: text(o.payment_status) ?? "", paymentFailedAt: text(o.payment_failed_at), promoCode: text(o.promo_code), tipCents: count(o.tip_cents), tipStatus: text(o.tip_status) ?? "none", refundableCents: count(o.refundable_cents),
    stops: rows(o.stops).flatMap((s): OrderStop[] => (text(s.id) ? [{ id: text(s.id)!, kind: s.kind as StopKind, date: text(s.date) ?? "", status: s.status as RouteStopStatus, driver: text(s.driver), driverPhone: text(s.driver_phone), doneAt: text(s.done_at), exception: text(s.exception), exceptionNote: text(s.exception_note), photo: text(s.photo) }] : [])),
    bagList: rows(o.bag_list).flatMap((b) => (text(b.tag) ? [{ tag: text(b.tag)!, custody: text(b.custody) ?? "", at: text(b.at) }] : [])),
    reports: rows(o.reports).flatMap((c) => (text(c.id) ? [{ id: text(c.id)!, issue: text(c.issue) ?? "other", details: text(c.details), status: text(c.status) ?? "", at: text(c.at) ?? "" }] : [])),
    refunds: rows(o.refunds).map((r) => ({ requestId: text(r.request_id), reason: text(r.reason) ?? "other", note: text(r.note), cents: count(r.cents), status: (["new", "pending", "succeeded", "failed"] as const).find((s) => s === r.status) ?? "new", failure: text(r.failure), by: text(r.by), at: text(r.at) ?? "" })),
  };
}
export const fetchOrder = async (id: string): Promise<OrderDetail | null> => { const a = await ask("admin_order", { p_order: id }); return a ? readOrder(a.data) : null; };

/** Made once per refund, so a second tap or a lost answer is the same refund. */
export const newRefundId = (): string => Crypto.randomUUID();
export async function refundOrder(input: { orderId: string; cents: number; reason: RefundReason | string; note: string; requestId: string }): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke("refund-order", { body: input });
    if (!error) return row(data).ok === true ? null : text(row(data).message) ?? "That didn't go through. Try again.";
    const answer = await (error as { context?: Response }).context?.json?.().catch(() => null);
    return text(row(answer).message) ?? "That didn't go through. Try again. A refund can't be sent twice.";
  } catch {
    return "You're offline. Try again. A refund can't be sent twice.";
  }
}

// ── Drivers ──
export interface Driver { id: string; name: string; phone: string | null; vehicle: string | null; plate: string | null; onlineSince: string | null; pausedAt: string | null; pausedNote: string | null; licenseExpires: string | null; insuranceExpires: string | null; openToday: number; doneToday: number; doneWeek: number; rating: number | null; ratings: number }
export async function fetchDrivers(): Promise<Driver[] | null> {
  const a = await ask("admin_drivers");
  return a && Array.isArray(a.data) ? rows(a.data).flatMap((d) => (text(d.id) ? [{ id: text(d.id)!, name: text(d.name) ?? "No name", phone: text(d.phone), vehicle: text(d.vehicle), plate: text(d.plate), onlineSince: text(d.online_since), pausedAt: text(d.paused_at), pausedNote: text(d.paused_note), licenseExpires: text(d.license_expires), insuranceExpires: text(d.insurance_expires), openToday: count(d.open_today), doneToday: count(d.done_today), doneWeek: count(d.done_week), rating: num(d.rating), ratings: count(d.ratings) }] : [])) : null;
}
export const pauseDriver = (id: string, note: string) => save("pause_driver", { p_driver: id, p_note: note });
export const resumeDriver = (id: string) => save("resume_driver", { p_driver: id });
