import { longDayLabel } from "@rapidual/shared";
import { orderIsActive } from "@rapidual/utils";
import type { ActiveDeletion, EndsWithAccount } from "@rapidual/ui";
import { ask } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";
import { formatUsd } from "@/staff/lib/money";
import { supabase } from "./supabase";

interface Closing { orderId: string | null; openJob: boolean; hold: boolean; driving: boolean; weekly: boolean; creditCents: number; driver: boolean }
export const readClosing = (v: unknown): Closing | null => (isRow(v) && typeof v.open_job === "boolean"
  ? { orderId: typeof v.on_demand === "string" ? v.on_demand : null, openJob: v.open_job, hold: v.hold === true, driving: v.driving === true, weekly: v.weekly === true, creditCents: typeof v.credit_cents === "number" ? v.credit_cents : 0, driver: v.driver === true }
  : null);
/** Null when the server doesn't say. It checks all of this again before it deletes anything. */
async function closing(): Promise<Closing | null> {
  const found = await ask("account_closing", readClosing);
  return found === "old" ? null : found;
}
export async function loadEndsWithAccount(): Promise<EndsWithAccount | null> {
  const found = await closing();
  return found ? { weekly: found.weekly, credit: found.creditCents > 0 ? formatUsd(found.creditCents) : null, driver: found.driver } : null;
}

/** Live orders only. Returns null when nothing is active. */
export async function loadActiveDeletion(): Promise<ActiveDeletion | null> {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) return null;

  const [{ data: orders }, { data: shop }] = await Promise.all([
    supabase.from("orders").select("id, stage, bag_count, scheduled_for").eq("user_id", userId),
    supabase.from("shop_orders").select("id, state, delivery").eq("user_id", userId).in("state", ["placing", "placed", "confirmed"]),
  ]);

  const laundry = (orders ?? []).filter((row) => orderIsActive(String(row.stage)));
  const stores = (shop ?? []).filter((row) => row.delivery !== "delivered" && row.delivery !== "closed");
  if (laundry.length === 0 && stores.length === 0) {
    const now = await closing();
    if (now?.openJob) return { bags: 1, returnOn: null, where: "now", orderId: now.orderId ?? "", label: "Pickup" };
    if (now?.driving) return { bags: 0, returnOn: null, where: "driving", orderId: "", label: "Your route" };
    if (now?.hold) return { bags: 0, returnOn: null, where: "hold", orderId: "", label: "Payment" };
    return null;
  }

  if (laundry.length > 0) {
    const bags = laundry.reduce((sum, row) => sum + Number(row.bag_count ?? 0), 0);
    // The order that finishes last decides what we say.
    const last = laundry.reduce((best, row) => (String(row.scheduled_for) > String(best.scheduled_for) ? row : best), laundry[0]!);
    const orderId = String(last.id ?? "");
    const booked = last.stage === "scheduled" || last.stage === "driver_enroute_pickup";
    const moving = last.stage === "picked_up" || last.stage === "driver_enroute_delivery";
    const { data: back } = booked ? { data: null } : await supabase.from("stops").select("service_date").eq("order_id", orderId).eq("kind", "laundry_return").maybeSingle();
    return {
      bags: Math.max(bags, 1),
      returnOn: booked ? label(last.scheduled_for) : label(back?.service_date),
      where: booked ? "booked" : moving ? "moving" : "washhq",
      orderId,
      label: "Laundry order",
    };
  }

  const first = stores[0];
  return {
    bags: stores.length,
    returnOn: null,
    where: "store",
    orderId: String(first?.id ?? ""),
    label: "Store order",
  };
}

const label = (when: unknown): string | null => (typeof when === "string" && when ? longDayLabel(when) || null : null);
