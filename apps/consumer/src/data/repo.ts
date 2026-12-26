/**
 * Live data layer. Every read returns `null` when the backend isn't reachable
 * or the user isn't signed in. Null means "unknown": callers show a loading or
 * error state for it. Nothing falls back to sample data.
 */
import { keep } from "@/lib/lastSeen";
import { fetchOrderFees } from "@/data/onDemand";
import { supabase } from "@/lib/supabase";
import { noAnswer, saidWhy } from "@/lib/saidWhy";
import { isLive, currentUserId, ownerId } from "@/lib/live";
import { bagSubtotalCents, parseLaundryPaymentConfig, unpaidChargeBlocksBooking } from "@rapidual/utils";
import { listSavedCards } from "@/lib/payments";
import {
  UNPAID_CHARGE_STATUSES,
  laundryActivitySubtitle,
  mapUnpaidChargeRow,
  type UnpaidCharge,
  type UnpaidChargeRow,
} from "@/data/unpaidCharge";
import type { ActivityItem, ActivityStatus } from "@/data/activityTypes";
import { retailerName } from "@/data/retailers";
import { dayLabel, isServiceWeekday, type OrderStage } from "@rapidual/shared";
import { stepTimesFromBags, type BagEventRow, type LiveOrder } from "@/lib/liveOrder";

import { retailActivityItem } from "@/lib/retailActivity";

export type { UnpaidCharge, UnpaidChargeKind } from "@/data/unpaidCharge";

// ── Loyalty ────────────────────────────────────────────────
export async function fetchPoints(): Promise<number | null> {
  if (!(await isLive())) return null;
  const { data, error } = await supabase.from("loyalty_ledger").select("delta");
  if (error || !data) return null;
  return data.reduce((s, r) => s + (r.delta as number), 0);
}

// ── Activity (laundry orders + retail orders → one feed) ──
const STAGE_TO_STATUS: Record<string, ActivityStatus> = {
  scheduled: "upcoming",
  driver_enroute_pickup: "in_progress", picked_up: "in_progress", at_washhq: "in_progress",
  washing: "in_progress", folding: "in_progress", quality_check: "in_progress",
  driver_enroute_delivery: "in_progress", delivered: "completed",
};

// A to-one embed comes back as an object, a to-many as an array; both count.
const hasRating = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v != null);

export async function fetchActivity(): Promise<ActivityItem[] | null> {
  const uid = await ownerId();
  if (!uid) return null;
  const [laundry, retail] = await Promise.all([
    supabase.from("orders").select("id, stage, bag_count, per_bag_price, amount_cents, paid, payment_status, scheduled_for, created_at, counted_at, promo_code, ratings(id)")
      .eq("user_id", uid).order("created_at", { ascending: false }).limit(30).setHeader(...keep),
    supabase.from("retail_orders").select("id, status, subtotal_cents, created_at, retail_order_items(qty, product_id, retailer_id)")
      .eq("user_id", uid).order("created_at", { ascending: false }).limit(30).setHeader(...keep),
  ]);
  // One failed half would silently hide orders, so either failure is a failure.
  if (laundry.error || retail.error) return null;

  const items: ActivityItem[] = [];
  for (const o of laundry.data ?? []) {
    const status = STAGE_TO_STATUS[o.stage as string] ?? "upcoming";
    const bags = o.bag_count as number;
    const charged = o.paid === true || o.payment_status === "charged" || o.payment_status === "paid";
    // Once WashHQ counts, the server's amount is the only number shown, paid or
    // not. Before that a code's discount depends on the count, so with a code
    // on the order there is no honest total yet.
    const counted = charged || o.counted_at != null;
    const amount = counted && o.amount_cents != null
      ? (o.amount_cents as number) / 100
      : !counted && !o.promo_code
        ? bagSubtotalCents(bags) / 100
        : null;
    items.push({
      // Only a rewash is paid at zero.
      id: o.id as string, kind: "laundry", title: charged && o.amount_cents === 0 ? "Free rewash" : "Wash · Dry · Fold",
      subtitle: laundryActivitySubtitle({
        bagCount: bags,
        activityStatus: status,
        counted,
        paymentStatus: o.payment_status,
      }),
      date: dayLabel((o.scheduled_for ?? o.created_at) as string),
      amount, estimated: !counted,
      status, icon: "shirt",
      bags, stage: o.stage as string,
      rated: hasRating(o.ratings),
    });
  }
  for (const r of retail.data ?? []) {
    const rows = (r.retail_order_items as { qty: number; product_id: string; retailer_id: string }[] | null) ?? [];
    const stores = [...new Set(rows.map((i) => i.retailer_id))];
    items.push(retailActivityItem({
      id: r.id as string,
      status: r.status as string,
      subtotalCents: r.subtotal_cents as number,
      createdAt: r.created_at as string,
      storeName: stores.length === 1 ? retailerName(stores[0] ?? "") ?? null : null,
      lines: rows.map((i) => ({ productId: i.product_id, retailerId: i.retailer_id, qty: i.qty })),
    }));
  }
  return items;
}

// ── Live order card (Activity) ─────────────────────────────
/** Stage, driver, address and WashHQ scan times for one order. Null when not live. */
export async function fetchLiveOrder(id: string): Promise<LiveOrder | null> {
  const uid = await ownerId();
  if (!uid) return null;
  const { data, error } = await supabase
    .from("orders")
    .select("id, stage, bag_count, scheduled_for, created_at, driver, addresses(line1, city), bags(id, bag_events(to_status, created_at))")
    .eq("id", id)
    .eq("user_id", uid)
    .setHeader(...keep)
    .maybeSingle();
  if (error || !data) return null;
  const addr = (Array.isArray(data.addresses) ? data.addresses[0] : data.addresses) as { line1?: string; city?: string } | null;
  const d = data.driver as { name?: unknown; vehicle?: unknown } | null;
  return {
    id: data.id as string,
    stage: data.stage as OrderStage,
    bags: data.bag_count as number,
    scheduledFor: (data.scheduled_for as string | null) ?? null,
    address: addr?.line1 ? [addr.line1, addr.city].filter(Boolean).join(", ") : null,
    driver: d && typeof d.name === "string"
      ? { name: d.name, // The database fills in "Route car" when it doesn't know the car. That isn't one.
        vehicle: typeof d.vehicle === "string" && d.vehicle !== "Route car" ? d.vehicle : undefined }
      : null,
    stepTimes: stepTimesFromBags(data.created_at as string, (data.bags ?? []) as { bag_events?: BagEventRow[] | null }[]),
  };
}

/** "none": the server answered, and there's no booking of theirs left to remove. "unknown": no answer. */
export async function removeOrder(id: string, only?: "never booked"): Promise<"removed" | "none" | "unknown"> {
  if (!(await isLive())) return "unknown";
  try {
    // RLS and the stage filter can match nothing without an error, so ask for the row back.
    const gone = supabase.from("orders").delete().eq("id", id).eq("stage", "scheduled");
    // A pickup with a card on it is booked. Tidying up after one that wasn't must never reach it.
    const { data, error } = await (only ? gone.eq("payment_status", "unpaid") : gone).select("id");
    if (error || !Array.isArray(data)) return "unknown";
    return data.length === 1 ? "removed" : "none";
  } catch {
    return "unknown";
  }
}

export const cancelOrder = async (id: string): Promise<boolean> => (await removeOrder(id)) === "removed";

// ── Laundry order creation (wizard) ────────────────────────
const NOT_BOOKED = "That didn't book. Try again.";

/**
 * `id` is made on the phone, once per booking. If the answer gets lost, sending it again
 * with the same id can't book a second pickup. `unsure` means no answer came back.
 */
export async function createLaundryOrder(input: {
  id: string;
  bagCount: number; perBag: number; scheduledForISO: string; routeId: string | null; addressId: string | null;
  preferences: Record<string, unknown>;
  promoCode?: string | null;
}): Promise<{ id: string | null; message?: string; unsure?: boolean }> {
  const uid = await currentUserId();
  if (!uid || !(await isLive())) return { id: null };
  const { data, error } = await supabase.from("orders").insert({
    id: input.id, user_id: uid, bag_count: input.bagCount, per_bag_price: input.perBag,
    scheduled_for: input.scheduledForISO, route_id: input.routeId,
    address_id: input.addressId, preferences: input.preferences,
    promo_code: input.promoCode,
    estimated_bag_count: input.bagCount,
  }).select("id").single();
  if (!error) return { id: data.id as string };
  if (error.code === "23505") {
    // The first try got there. It's theirs only if they can read it.
    const { data: mine } = await supabase.from("orders").select("id").eq("id", input.id).eq("user_id", uid).maybeSingle();
    if (mine) return { id: input.id };
  }
  if (noAnswer(error)) return { id: null, unsure: true, message: "We lost the connection. Try again. You won't be booked twice." };
  return { id: null, message: saidWhy(error, NOT_BOOKED) };
}

// ── Ratings + claims ────────────────────────────────────────
export async function submitRating(orderId: string, r: { driver: number; timeliness: number; quality: number; tipCents: number; comments: string }): Promise<boolean> {
  const uid = await currentUserId();
  // Not signed in means not saved. Saying thanks would be a lie.
  if (!uid || !(await isLive())) return false;
  const c = (n: number) => Math.max(1, Math.min(5, Math.round(n)));
  const { error } = await supabase.from("ratings").upsert({
    order_id: orderId, user_id: uid, /* Skipped isn't one star. */ driver: r.driver > 0 ? c(r.driver) : null, timeliness: c(r.timeliness),
    quality: c(r.quality), tip_cents: r.tipCents, comments: r.comments || null,
  }, { onConflict: "order_id" });
  return !error;
}

/** True only when the report is stored. */
export async function submitClaim(orderId: string | null, issue: string, details: string, photoPath: string | null, claimedBags?: number): Promise<boolean> {
  const uid = await currentUserId();
  if (!uid || !(await isLive())) return false;
  const { error } = await supabase.from("claims").insert({
    order_id: orderId, user_id: uid, issue, details: details || null, photo_path: photoPath,
    // Left out for every other report, so it still saves before 0062 is applied.
    ...(claimedBags === undefined ? {} : { claimed_bags: claimedBags }),
  });
  return !error;
}

// ── Standing pickup ─────────────────────────────────────────
export interface Standing { active: boolean; weekday: number; bags: number }

/** "none" is an answer: they never saved one. Null means nobody knows, so nothing may be saved over it. */
export async function fetchStanding(): Promise<Standing | "none" | null> {
  if (!(await isLive())) return null;
  const { data, error } = await supabase.from("standing_pickups").select("active, weekday, bags").maybeSingle();
  if (error) return null;
  return data ? { active: data.active as boolean, weekday: data.weekday as number, bags: data.bags as number } : "none";
}

export async function saveStanding(s: Standing): Promise<boolean> {
  const uid = await currentUserId();
  if (!uid || !(await isLive())) return false;
  const { error } = await supabase.from("standing_pickups").upsert({ user_id: uid, ...s, updated_at: new Date().toISOString() });
  return !error;
}

// ── Notifications inbox + push tokens ───────────────────────
export interface InboxRow { id: string; title: string; body: string; icon: string; read: boolean; created_at: string }

export async function fetchInbox(): Promise<InboxRow[] | null> {
  if (!(await isLive())) return null;
  const { data, error } = await supabase.from("notifications")
    .select("id, title, body, icon, read, created_at")
    .order("created_at", { ascending: false }).limit(50).setHeader(...keep);
  return error ? null : (data as InboxRow[]);
}

export async function markInboxRead(): Promise<void> {
  if (!(await isLive())) return;
  await supabase.from("notifications").update({ read: true }).eq("read", false);
}

export async function savePushToken(token: string, platform: "ios" | "android" | "web"): Promise<void> {
  const uid = await currentUserId();
  if (!uid || !(await isLive())) return;
  const { error } = await supabase.rpc("register_push_token", {
    p_token: token,
    p_platform: platform,
    p_app: "consumer",
  });
  if (error) throw error;
}

export async function removePushToken(token: string): Promise<void> {
  const uid = await currentUserId();
  if (!uid || !(await isLive()) || token.length === 0) return;
  const { error } = await supabase.rpc("unregister_push_token", { p_token: token });
  if (error) throw error;
}

// ── History / impact / capacity ─────────────────────────────
export async function fetchPickupHistory(): Promise<{ weekday: number; bags: number }[] | null> {
  const uid = await ownerId();
  if (!uid) return null;
  const { data, error } = await supabase.from("orders").select("scheduled_for, bag_count")
    .eq("user_id", uid).order("scheduled_for", { ascending: false }).limit(24);
  if (error || !data) return null;
  // A weekend order from before the Monday to Friday week is not a day we can suggest.
  return data
    .map((o) => ({ weekday: new Date(o.scheduled_for as string).getDay(), bags: o.bag_count as number }))
    .filter((o) => isServiceWeekday(o.weekday));
}

export interface ImpactSnapshot {
  bagsWashed: number;
  ordersCounted: number;
  storeStopsShared: number;
  dualDays: number;
  /** Null when the WashHQ depot has no coordinates and a dual day is waiting. */
  milesSaved: number | null;
  co2Kg: number | null;
  dualDaysPendingDistance: number;
  depotConfigured: boolean;
  asOf: string | null;
  factor: { value: number; unit: string; source: string; sourceUrl: string } | null;
}

/**
 * Member impact from `impact_for_user`. `store_stops_shared` counts store pickups only.
 * Null when offline or the RPC fails. Callers must not treat null as zero.
 */
export async function fetchImpact(): Promise<ImpactSnapshot | null> {
  if (!(await isLive())) return null;
  const { data, error } = await supabase.rpc("impact_for_user");
  if (error || !data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  const factor = row.factor as Record<string, unknown> | null;
  const miles = row.miles_saved;
  const co2 = row.co2_kg;
  return {
    bagsWashed: Number(row.bags_washed ?? 0),
    ordersCounted: Number(row.orders_counted ?? 0),
    storeStopsShared: Number(row.store_stops_shared ?? 0),
    dualDays: Number(row.dual_days ?? 0),
    milesSaved: miles == null ? null : Number(miles),
    co2Kg: co2 == null ? null : Number(co2),
    dualDaysPendingDistance: Number(row.dual_days_pending_distance ?? 0),
    depotConfigured: row.depot_configured === true,
    asOf: typeof row.as_of === "string" ? row.as_of : null,
    factor: factor && typeof factor.source === "string"
      ? {
          value: Number(factor.value ?? 0),
          unit: String(factor.unit ?? ""),
          source: String(factor.source),
          sourceUrl: String(factor.source_url ?? ""),
        }
      : null,
  };
}

/** Bag count of the last order WashHQ counted. Null when there isn't one. */
export async function fetchLastBagCount(): Promise<number | null> {
  const uid = await ownerId();
  if (!uid) return null;
  const { data, error } = await supabase
    .from("orders")
    .select("bag_count")
    .eq("user_id", uid)
    .not("counted_at", "is", null)
    .order("counted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const bags = data.bag_count;
  return typeof bags === "number" && bags >= 1 ? bags : null;
}

export async function committedBagsFor(routeId: string, isoDate: string): Promise<number | null> {
  if (!(await isLive())) return null;
  const { data, error } = await supabase.rpc("committed_bags", { p_route: routeId, p_date: isoDate.slice(0, 10) });
  return error ? null : (data as number);
}

// ── Account ─────────────────────────────────────────────────
const CHARGE_COLUMNS = "id, amount_cents, bag_count, scheduled_for, stripe_payment_method_id, payment_status, counted_at, paid";

export type UnpaidChargeLoad =
  | { status: "empty" }
  | { status: "error" }
  | { status: "charge"; charge: UnpaidCharge };

interface ChargeQuery {
  eq: (column: string, value: string) => ChargeQuery;
  order: (column: string, options: { ascending: boolean }) => ChargeQuery;
  limit: (count: number) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

function chargeQuery(uid: string, orderId?: string): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> {
  let query = supabase.from("orders")
    .select(CHARGE_COLUMNS)
    .eq("user_id", uid)
    .in("payment_status", [...UNPAID_CHARGE_STATUSES])
    .eq("paid", false)
    .not("counted_at", "is", null) as unknown as ChargeQuery;
  if (orderId) query = query.eq("id", orderId);
  return query.order("counted_at", { ascending: false }).limit(1);
}

function firstRow(data: unknown): UnpaidChargeRow | null {
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = data[0];
  if (!row || typeof row !== "object") return null;
  return row as UnpaidChargeRow;
}

async function bookingBlocked(): Promise<boolean> {
  try {
    const { data: config } = await supabase.rpc("laundry_payment_config");
    return unpaidChargeBlocksBooking(parseLaundryPaymentConfig(config), true);
  } catch {
    return unpaidChargeBlocksBooking(parseLaundryPaymentConfig(null), true);
  }
}

/** A "Pick up now" order has already paid its hold. Null when we can't tell how much. */
async function onlyWhatsDue(charge: UnpaidCharge): Promise<UnpaidCharge | null> {
  const fees = await fetchOrderFees(charge.orderId);
  if (fees === undefined) return null;
  return fees ? { ...charge, amountCents: Math.max(0, charge.amountCents - fees.takenCents) } : charge;
}

/** Counted charge that still needs a card update or bank verification. */
export async function loadUnpaidCharge(orderId?: string): Promise<UnpaidChargeLoad> {
  const uid = await ownerId();
  if (!uid) return { status: "empty" };
  try {
    const result = await chargeQuery(uid, orderId);
    if (result.error) return { status: "error" };
    const row = firstRow(result.data);
    if (!row) return { status: "empty" };
    const methodId = row.stripe_payment_method_id;
    if (typeof methodId !== "string") return { status: "empty" };
    const cards = await listSavedCards();
    const card = cards?.ok ? cards.cards.find((item) => item.id === methodId) ?? null : null;
    const charge = mapUnpaidChargeRow(
      row,
      card ? { brand: card.brand, last4: card.last4 } : null,
      await bookingBlocked(),
    );
    if (!charge) return { status: "empty" };
    const due = await onlyWhatsDue(charge);
    return due ? { status: "charge", charge: due } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

/**
 * Owner-readable settlement for one order. RLS `own orders` lets the customer
 * select `paid` and `payment_status`. Writes to those columns are blocked;
 * reads are not. Empty or unknown is not a paid signal.
 */
export type HeldOrderRead =
  | { status: "paid" }
  | { status: "needs_card"; charge: UnpaidCharge | null }
  | { status: "holding" }
  | { status: "closed"; message: string }
  | { status: "unknown" };

export async function readHeldOrder(orderId: string): Promise<HeldOrderRead> {
  const uid = await ownerId();
  if (!uid) return { status: "unknown" };
  try {
    const { data, error } = await supabase.from("orders")
      .select("id, paid, payment_status, amount_cents, bag_count, scheduled_for, stripe_payment_method_id, counted_at")
      .eq("id", orderId)
      .eq("user_id", uid)
      .maybeSingle();
    if (error || !data || typeof data !== "object") return { status: "unknown" };
    const row = data as UnpaidChargeRow;
    const paymentStatus = typeof row.payment_status === "string" ? row.payment_status : "";
    if (row.paid === true || paymentStatus === "charged" || paymentStatus === "paid") return { status: "paid" };
    if (paymentStatus === "authentication_required") return { status: "holding" };
    if (paymentStatus === "canceled") {
      return { status: "closed", message: "This charge was canceled." };
    }
    if (paymentStatus === "failed") {
      return { status: "closed", message: "This charge didn't go through. It can't be retried from the app." };
    }
    if (paymentStatus === "payment_needed") {
      const methodId = row.stripe_payment_method_id;
      const cards = typeof methodId === "string" ? await listSavedCards() : null;
      const card = cards?.ok ? cards.cards.find((item) => item.id === methodId) ?? null : null;
      const charge = mapUnpaidChargeRow(
        { ...row, payment_status: "payment_needed" },
        card ? { brand: card.brand, last4: card.last4 } : null,
        false,
      );
      return { status: "needs_card", charge: charge && await onlyWhatsDue(charge) };
    }
    return { status: "unknown" };
  } catch {
    return { status: "unknown" };
  }
}

/** Real unpaid counted charge, or null when there isn't one with a known card. */
export async function fetchUnpaidCharge(orderId?: string): Promise<UnpaidCharge | null> {
  try {
    const loaded = await loadUnpaidCharge(orderId);
    return loaded.status === "charge" ? loaded.charge : null;
  } catch {
    return null;
  }
}

/** `appleCode` is from confirmAppleForDeletion, for an account that signs in with Apple. */
export async function deleteAccount(appleCode?: string): Promise<{ ok: boolean; message?: string; code?: string; nothingDeleted?: boolean; appleByHand?: boolean }> {
  try {
    const { data, error } = await supabase.functions.invoke("delete-account", {
      body: { confirm: "DELETE", ...(appleCode ? { authorizationCode: appleCode } : {}) },
    });
    if (error) {
      const parsed = await readFunctionBody(error);
      if (!parsed.message && !parsed.code) throw new Error(error.message || "No response");
      return {
        ok: false,
        message: parsed.message ?? error.message,
        code: parsed.code,
        nothingDeleted: parsed.nothingDeleted !== false,
      };
    }
    const body = data as { ok?: boolean; message?: string; code?: string; nothingDeleted?: boolean; appleByHand?: boolean } | null;
    if (!body) throw new Error("No response");
    if (body.ok !== true) {
      return {
        ok: false,
        message: body.message ?? "No response",
        code: body.code,
        nothingDeleted: body.nothingDeleted !== false,
      };
    }
    return { ok: true, appleByHand: body.appleByHand === true };
  } catch (e) {
    throw e instanceof Error ? e : new Error("No response");
  }
}

async function readFunctionBody(error: { message: string; context?: unknown }): Promise<{ message?: string; code?: string; nothingDeleted?: boolean }> {
  const context = error.context;
  if (typeof context === "object" && context !== null && "json" in context && typeof (context as { json?: unknown }).json === "function") {
    try {
      const body = await (context as { json: () => Promise<unknown> }).json() as { message?: unknown; code?: unknown; nothingDeleted?: unknown };
      return {
        message: typeof body.message === "string" ? body.message : undefined,
        code: typeof body.code === "string" ? body.code : undefined,
        nothingDeleted: body.nothingDeleted === false ? false : undefined,
      };
    } catch {
      return {};
    }
  }
  return {};
}
