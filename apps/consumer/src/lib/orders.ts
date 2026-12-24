import { ownerId } from "./live";
import { supabase } from "./supabase";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RETAIL_STATUS = new Set(["pending_payment", "paid", "out_for_delivery", "delivered", "canceled"]);

export type OrderDestination =
  | { kind: "laundry" }
  | { kind: "retail"; status: string }
  | { kind: "missing" }
  | { kind: "error"; message: string };

/** Laundry pushes open /orders/:id, which lands on Track so the charge banner is on screen. */
export function laundryTrackPath(orderId: string): string {
  return `/track?id=${orderId}`;
}

export type LaundryPushBanner = "verify_card" | "payment_needed" | "none";

export function laundryPushLanding(orderId: string, paymentStatus: string | null): {
  screen: "track";
  path: string;
  banner: LaundryPushBanner;
} {
  const banner: LaundryPushBanner = paymentStatus === "authentication_required"
    ? "verify_card"
    : paymentStatus === "payment_needed"
      ? "payment_needed"
      : "none";
  return { screen: "track", path: laundryTrackPath(orderId), banner };
}

/** Where a push deep link for this id should land. Missing and errors stay distinct. */
export async function resolveOrderDestination(id: string): Promise<OrderDestination> {
  if (!UUID.test(id)) return { kind: "missing" };
  try {
    const uid = await ownerId();
    if (!uid) return { kind: "error", message: "Couldn't open this order." };
    const laundry = await supabase.from("orders").select("id").eq("id", id).eq("user_id", uid).maybeSingle();
    if (laundry.error) return { kind: "error", message: "Couldn't open this order." };
    if (laundry.data) return { kind: "laundry" };

    const retail = await supabase.from("retail_orders").select("status").eq("id", id).eq("user_id", uid).maybeSingle();
    if (retail.error) return { kind: "error", message: "Couldn't open this order." };
    const status = retail.data && typeof retail.data.status === "string" ? retail.data.status : null;
    if (status && RETAIL_STATUS.has(status)) return { kind: "retail", status };
    return { kind: "missing" };
  } catch {
    return { kind: "error", message: "Couldn't open this order." };
  }
}
