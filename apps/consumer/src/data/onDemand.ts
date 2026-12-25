import { keep } from "@/lib/lastSeen";
import { supabase } from "@/lib/supabase";
import { ownerId } from "@/lib/live";

export type ReturnMode = "scheduled" | "on_demand";
export type JobState =
  | "requested" | "offering" | "no_driver" | "accepted" | "en_route" | "arrived"
  | "picked_up" | "at_washhq" | "counted" | "ready" | "out_for_delivery" | "delivered" | "canceled" | "expired";
const STATES: readonly JobState[] = ["requested", "offering", "no_driver", "accepted", "en_route", "arrived", "picked_up", "at_washhq", "counted", "ready", "out_for_delivery", "delivered", "canceled", "expired"];
/** Before the bags are in the driver's hands. Only these belong to the "Pick up now" screen. */
export const WAITING: readonly JobState[] = ["requested", "offering", "no_driver", "accepted", "en_route", "arrived"];

export interface OnDemandTerms {
  minBags: number;
  maxBags: number;
  tripFeeCents: number;
  nightFeeCents: number;
  /** The weekday a free return comes back, YYYY-MM-DD. */
  readyBy: string;
}
export type OnDemandStatus =
  | { open: true; terms: OnDemandTerms }
  | { open: false; reason: string; opensAt: string | null; closedFor: string | null };

export interface Job {
  id: string;
  state: JobState;
  orderId: string | null;
  addressId: string | null;
  bags: number;
  totalCents: number | null;
  cancelFeeCents: number;
  returnMode: ReturnMode;
}
export interface JobDriver { firstName: string; vehicle: string | null; plate: string | null; at: { lat: number; lng: number } | null }

type Row = Record<string, unknown>;
const row = (v: unknown): Row | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : null);
const cents = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** A missing price means "not open". Nobody is shown half a price. */
export function readStatus(data: unknown): OnDemandStatus {
  const r = row(data);
  const closed = { open: false as const, reason: text(r?.reason) ?? "off", opensAt: text(r?.opens_at), closedFor: text(r?.closed_for) };
  if (!r || r.open !== true) return closed;
  const terms = { minBags: cents(r.min_bags), maxBags: cents(r.max_bags), tripFeeCents: cents(r.trip_fee_cents), nightFeeCents: cents(r.night_fee_cents), readyBy: text(r.ready_by) };
  return Object.values(terms).some((v) => v === null) ? { ...closed, reason: "off" } : { open: true, terms: terms as OnDemandTerms };
}

export function readJob(data: unknown): Job | null {
  const r = row(data);
  const state = STATES.find((s) => s === r?.state);
  if (!r || typeof r.id !== "string" || !state) return null;
  const bag = cents(r.bag_cents);
  return {
    id: r.id, state, orderId: text(r.order_id), addressId: text(r.address_id), bags: cents(r.bags) ?? 0,
    totalCents: bag === null ? null : bag + (cents(r.trip_fee_cents) ?? 0) + (cents(r.night_fee_cents) ?? 0),
    cancelFeeCents: cents(r.cancel_fee_cents) ?? 0, returnMode: r.return_mode === "on_demand" ? "on_demand" : "scheduled",
  };
}

/** The limits people read while they wait. From the settings that enforce them. */
export interface OnDemandRules { searchMinutes: number; waitMinutes: number; cancelFreeMinutes: number }
const minutes = (v: unknown): number | null => { const s = cents(v); return s === null || s < 60 ? null : Math.round(s / 60); };
/** Null when any is missing. The screen then says it without a number. */
export function readRules(data: unknown): OnDemandRules | null {
  const r = row(data);
  const searchMinutes = minutes(r?.search_seconds), waitMinutes = minutes(r?.wait_seconds), cancelFreeMinutes = minutes(r?.cancel_free_seconds);
  return searchMinutes === null || waitMinutes === null || cancelFreeMinutes === null ? null : { searchMinutes, waitMinutes, cancelFreeMinutes };
}
export async function fetchOnDemandRules(): Promise<OnDemandRules | null> {
  try {
    const { data, error } = await supabase.rpc("on_demand_rules");
    return error ? null : readRules(data);
  } catch {
    return null;
  }
}

/** Closed on any failure. Home shows nothing rather than an offer it can't keep. */
export async function fetchOnDemandStatus(addressId: string): Promise<OnDemandStatus> {
  try {
    const { data, error } = await supabase.rpc("on_demand_status", { p_address: addressId });
    return error ? readStatus(null) : readStatus(data);
  } catch {
    return readStatus(null);
  }
}

const JOB = "id, state, order_id, address_id, bags, bag_cents, trip_fee_cents, night_fee_cents, cancel_fee_cents, return_mode";

/** The pickup on its way right now. Null when there isn't one. Undefined when it couldn't be read. */
export async function fetchActiveJob(): Promise<Job | null | undefined> {
  try {
    const uid = await ownerId();
    if (!uid) return null;
    // An admin can read everyone's jobs, so this names whose.
    const { data, error } = await supabase.from("jobs").select(JOB).eq("user_id", uid).eq("mode", "on_demand").in("state", [...WAITING]).limit(1);
    return error ? undefined : readJob(data?.[0]);
  } catch {
    return undefined;
  }
}

export async function fetchJob(id: string): Promise<Job | undefined> {
  try {
    const { data, error } = await supabase.from("jobs").select(JOB).eq("id", id).maybeSingle();
    return error ? undefined : readJob(data) ?? undefined;
  } catch {
    return undefined;
  }
}

export async function fetchJobDriver(jobId: string): Promise<JobDriver | null> {
  try {
    const { data, error } = await supabase.rpc("job_driver_position", { p_job: jobId });
    const r = row(Array.isArray(data) ? data[0] : null);
    const name = text(r?.first_name);
    if (error || !r || !name) return null;
    return { firstName: name, vehicle: text(r.vehicle), plate: text(r.plate), at: typeof r.lat === "number" && typeof r.lng === "number" ? { lat: r.lat, lng: r.lng } : null };
  } catch {
    return null;
  }
}

/** What canceling costs right now. Null when it couldn't be asked, so nobody agrees to a fee they weren't shown. */
export async function cancelQuote(jobId: string): Promise<number | null> {
  try {
    const { data, error } = await supabase.rpc("cancel_quote", { p_job: jobId });
    return error ? null : cents(data);
  } catch {
    return null;
  }
}

export async function keepLooking(jobId: string): Promise<boolean> {
  try {
    const { error } = await supabase.rpc("keep_looking", { p_job: jobId });
    return !error;
  } catch {
    return false;
  }
}

/** What a "Pick up now" order costs besides the bags, and how much of the total has been taken. */
export interface OrderFees { jobId: string; tripCents: number; nightCents: number; takenCents: number; returnOnDemand: boolean }

/** The table isn't there until 0055 is applied. That's the same as having no on-demand orders. */
const noTable = (code: unknown) => code === "42P01" || code === "PGRST205" || code === "PGRST202";

/** Null for a scheduled order. Undefined when it couldn't be read, so nobody is shown the wrong amount. */
export async function fetchOrderFees(orderId: string): Promise<OrderFees | null | undefined> {
  try {
    const { data, error } = await supabase.from("jobs").select("id, mode, trip_fee_cents, night_fee_cents, return_mode").eq("order_id", orderId).setHeader(...keep).maybeSingle();
    if (error) return noTable(error.code) ? null : undefined;
    const r = row(data);
    if (!r || r.mode !== "on_demand" || typeof r.id !== "string") return null;
    const receipt = await supabase.rpc("job_receipt", { p_job: r.id });
    if (receipt.error || !Array.isArray(receipt.data)) return undefined;
    const taken = receipt.data.reduce((sum: number, c: unknown) => sum + (cents(row(c)?.captured_cents) ?? 0), 0);
    return { jobId: r.id, tripCents: cents(r.trip_fee_cents) ?? 0, nightCents: cents(r.night_fee_cents) ?? 0, takenCents: taken, returnOnDemand: r.return_mode === "on_demand" };
  } catch {
    return undefined;
  }
}
