import { supabase } from "@/lib/supabase";
import { cancelPickup } from "@/lib/payments";

type Row = Record<string, unknown>;
const row = (v: unknown): Row => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Numbers by name. One that's missing stays null and shows as a dash, never as zero. */
export interface Metrics { from: string; all: (key: string) => number | null; onDemand: (key: string) => number | null }

export async function fetchMetrics(days: number): Promise<Metrics | null> {
  try {
    const [{ data, error }, refunds, drivers] = await Promise.all([
      supabase.rpc("business_metrics", { p_days: days }),
      supabase.rpc("refunded_cents", { p_days: days }),
      supabase.rpc("owed_to_drivers_cents"),
    ]);
    // A dash, not a zero, when it can't be read.
    const r: Row = { ...row(data), refunded_cents: refunds?.error ? null : refunds?.data, driver_owed_cents: drivers?.error ? null : drivers?.data };
    if (error || typeof r.from !== "string") return null;
    const od = row(r.on_demand);
    return { from: r.from, all: (k) => num(r[k]), onDemand: (k) => num(od[k]) };
  } catch {
    return null;
  }
}

export interface Person { id: string; name: string }
export interface BoardJob { id: string; state: string; bags: number; city: string | null; customer: string; driver: string | null; minutes: number; late: string | null; canCancel: boolean }
export interface Board { enabled: boolean; offers: "off" | "test" | "live"; customers: Person[]; drivers: Person[]; online: number; jobs: BoardJob[] }

const list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(row) : []);
const people = (v: unknown): Person[] => list(v).flatMap((p) => (typeof p.id === "string" ? [{ id: p.id, name: String(p.name ?? "No name") }] : []));
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function readBoard(data: unknown): Board | null {
  const r = row(data);
  if (typeof r.enabled !== "boolean") return null;
  return {
    enabled: r.enabled, offers: r.driver_offers === "test" || r.driver_offers === "live" ? r.driver_offers : "off",
    customers: people(r.customers), drivers: people(r.drivers), online: num(r.online) ?? 0,
    jobs: list(r.jobs).flatMap((j) => (typeof j.id === "string" ? [{
      id: j.id, state: String(j.state), bags: num(j.bags) ?? 0, city: text(j.city), customer: String(j.customer ?? "Customer"), driver: text(j.driver),
      minutes: num(j.minutes) ?? 0, late: text(j.late), canCancel: j.can_cancel === true,
    }] : [])),
  };
}

export async function fetchBoard(): Promise<Board | null> {
  try {
    const { data, error } = await supabase.rpc("on_demand_board");
    return error ? null : readBoard(data);
  } catch {
    return null;
  }
}

/** Null when it saved, or what to show. */
const save = async (name: string, args: Row): Promise<string | null> => {
  try {
    const { error } = await supabase.rpc(name, args);
    if (!error) return null;
    return error.code === "P0001" ? `${error.message}.` : "That didn't save. Try again.";
  } catch {
    return "You're offline. That wasn't saved.";
  }
};
export const setOnDemand = (enabled: boolean, testDrivers: boolean) => save("set_on_demand", { p_enabled: enabled, p_test_drivers: testDrivers });
export const setTester = (who: string, as: "customer" | "driver", on: boolean) => save("set_on_demand_tester", { p_email: who, p_as: as, p_on: on });
/** Free for the customer, always. */
export const adminCancel = async (jobId: string): Promise<string | null> => {
  const done = await cancelPickup(jobId, 0);
  return done.ok ? null : done.message;
};

export const LATE: Record<string, string> = {
  no_match: "No driver after 3 minutes",
  driver_quiet: "The driver's phone has gone quiet",
  stuck_at_door: "At the door for 15 minutes. Call the driver.",
  not_at_washhq: "Bags picked up 90 minutes ago, not at WashHQ yet",
  no_return_driver: "Clean for 20 minutes with no driver to bring it back",
  hold_ending: "The card hold ends within 48 hours. Count these bags.",
};
export const STATE: Record<string, string> = {
  requested: "Waiting on their card", offering: "Finding a driver", no_driver: "Nobody nearby. Customer is choosing.", accepted: "Driver on the job", en_route: "On the way",
  arrived: "At the door", picked_up: "Headed to WashHQ", at_washhq: "At WashHQ", counted: "Being washed", ready: "Clean", out_for_delivery: "On the way back",
};
export const ago = (minutes: number) => (minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.floor(minutes / 60)} hr` : `${Math.floor(minutes / 1440)} ${minutes < 2880 ? "day" : "days"}`);

/** "96%", with the real count beside it, because 1 of 1 is also 100%. Nothing to divide by is a dash. */
export const share = (part: number | null, whole: number | null) => (part === null || !whole ? "–" : `${Math.round((part / whole) * 100)}%`);
export const seconds = (n: number | null) => (n === null ? "–" : n < 90 ? `${Math.round(n)} sec` : `${(n / 60).toFixed(1)} min`);
