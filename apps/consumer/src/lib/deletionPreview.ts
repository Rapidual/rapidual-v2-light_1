import { longDayLabel } from "@rapidual/shared";
import { orderIsActive } from "@rapidual/utils";
import type { ActiveDeletion } from "@rapidual/ui";
import { supabase } from "./supabase";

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
  if (laundry.length === 0 && stores.length === 0) return null;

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
