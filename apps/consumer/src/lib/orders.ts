import type { Order, LaundryPreferences, OrderStage } from "@rapidual/shared";
import { pickupQuote } from "@rapidual/utils";
import { supabase } from "./supabase";

export interface NewOrderInput {
  addressId: string;
  routeId: string;
  scheduledFor: string;
  bagCount: number;
  preferences: LaundryPreferences;
}

interface OrderRow {
  id: string;
  user_id: string;
  address_id: string | null;
  route_id: string | null;
  stage: OrderStage;
  bag_count: number;
  per_bag_price: number | null;
  scheduled_for: string;
  preferences: LaundryPreferences;
  created_at: string;
  updated_at: string;
}

const fromRow = (r: OrderRow): Order => ({
  id: r.id,
  userId: r.user_id,
  addressId: r.address_id ?? "",
  routeId: r.route_id ?? "",
  stage: r.stage,
  bagCount: r.bag_count,
  perBagPrice: r.per_bag_price ?? undefined,
  scheduledFor: r.scheduled_for,
  preferences: r.preferences,
  photos: [],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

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
    const laundry = await supabase.from("orders").select("id").eq("id", id).maybeSingle();
    if (laundry.error) return { kind: "error", message: "Couldn't open this order." };
    if (laundry.data) return { kind: "laundry" };

    const retail = await supabase.from("retail_orders").select("status").eq("id", id).maybeSingle();
    if (retail.error) return { kind: "error", message: "Couldn't open this order." };
    const status = retail.data && typeof retail.data.status === "string" ? retail.data.status : null;
    if (status && RETAIL_STATUS.has(status)) return { kind: "retail", status };
    return { kind: "missing" };
  } catch {
    return { kind: "error", message: "Couldn't open this order." };
  }
}

/** Loads a saved order so tracking follows the stage WashHQ and the driver write. */
export async function fetchTrackedOrder(id: string): Promise<Order | null> {
  if (!UUID.test(id)) return null;
  try {
    const { data, error } = await supabase
      .from("orders")
      .select("id, user_id, address_id, route_id, stage, bag_count, per_bag_price, scheduled_for, preferences, driver, created_at, updated_at")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return null;
    const order = fromRow(data as OrderRow);
    const driver = data.driver as Order["driver"] | null;
    if (driver && typeof driver.name === "string") order.driver = driver;
    return order;
  } catch {
    return null;
  }
}

/** Creates a per-bag order. Tries Supabase; falls back to a local order. */
export async function createOrder(input: NewOrderInput): Promise<Order> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const { data, error } = await supabase
        .from("orders")
        .insert({
          user_id: user.id,
          address_id: input.addressId,
          route_id: input.routeId,
          stage: "scheduled",
          bag_count: input.bagCount,
          per_bag_price: pickupQuote(input.bagCount).effectivePerBag,
          scheduled_for: input.scheduledFor,
          preferences: input.preferences,
        })
        .select()
        .single();
      if (!error && data) return fromRow(data as OrderRow);
    }
  } catch {
    // fall through
  }

  const now = new Date().toISOString();
  return {
    id: `ord_${Math.random().toString(36).slice(2, 8)}`,
    userId: "local",
    addressId: input.addressId,
    routeId: input.routeId,
    stage: "scheduled",
    bagCount: input.bagCount,
    perBagPrice: pickupQuote(input.bagCount).effectivePerBag,
    scheduledFor: input.scheduledFor,
    preferences: input.preferences,
    photos: [],
    createdAt: now,
    updatedAt: now,
  };
}
