/**
 * Live dispatch reads. Returns offline when Supabase isn't configured or nobody
 * is signed in. A signed-in user only receives the stops RLS allows.
 */
import { addDays, pickupWindowAt, type BagCustody, type LaundryPreferences, type StopException, type StopKind } from "@rapidual/shared";
import type { BagRow, RouteStopStatus, StopRow } from "@rapidual/utils";
import { env } from "@/lib/env";
import { ocToday } from "@/staff/lib/ocDate";
import { onlineDriverIds } from "@/staff/data/shifts";
import { isRow } from "./driverPay";
import { usePlant } from "./plantNames";
import { supabase } from "@/lib/supabase";
import { saidWhy } from "@/lib/saidWhy";

export interface StaffProfile {
  id: string;
  name: string;
  /** Has an open shift right now. */
  online: boolean;
}

export interface LiveOps {
  world: { stops: StopRow[]; bags: BagRow[] };
  userId: string;
  driverName: string;
  roles: { driver: boolean; washhq: boolean; admin: boolean };
  drivers: StaffProfile[];
}

export type LiveLoad =
  | { mode: "offline" }
  | { mode: "error"; message: string }
  | ({ mode: "live" } & LiveOps);

interface StopRecord {
  id: string;
  service_date: string;
  seq: number;
  kind: StopKind;
  status: RouteStopStatus;
  assigned_driver_id: string | null;
  accepted_at?: string | null;
  order_id: string | null;
  retail_order_id: string | null;
  shop_order_id?: string | null;
  customer_name: string;
  address_line: string;
  lat: number | null;
  lng: number | null;
  coord_source: string | null;
  route_id: string | null;
  expected_bag_count: number | null;
  parcel_count: number | null;
  partner: string | null;
  notes: string | null;
  proof_photo_path: string | null;
  exception: StopException | null;
  exception_note: string | null;
}

interface BookedOrder { preferences: LaundryPreferences | null; scheduled_for: string | null }

/**
 * Wash preferences and the pickup time by order id. Staff cannot read `orders`, because a row there
 * carries payment columns, so this asks staff_orders() (0046) for the safe ones.
 * A failure leaves both off the stop. It must not hide the route.
 */
async function bookedOrders(orderIds: string[]): Promise<Map<string, BookedOrder>> {
  if (orderIds.length === 0) return new Map();
  const { data, error } = await supabase.rpc("staff_orders", { p_orders: orderIds });
  if (error || !Array.isArray(data)) return new Map();
  return new Map((data as (BookedOrder & { id: string })[]).map((o) => [o.id, o]));
}

/** The fake 0005 point stays in the row. Callers must not route to it. */
export function liveStopPoint(row: {
  lat: number | null;
  lng: number | null;
  coord_source?: string | null;
}): { lat: number | null; lng: number | null } {
  if (row.coord_source === "legacy_default") return { lat: null, lng: null };
  return { lat: row.lat, lng: row.lng };
}

export const OFFLINE = "You're offline. This is your last saved view.";

export function supabaseConfigured(): boolean {
  return Boolean(env.supabaseUrl && env.supabaseAnonKey);
}

/** What's been scanned into the car, by stop. Null when that check is off, or the server doesn't have it. */
async function carLoads(): Promise<ReadonlyMap<string, string[]> | null> {
  try {
    const { data, error } = await supabase.rpc("my_loads");
    if (error || !isRow(data) || data.on !== true || !Array.isArray(data.loads)) return null;
    const by = new Map<string, string[]>();
    for (const l of data.loads.filter(isRow)) if (typeof l.stop_id === "string" && typeof l.tag === "string") by.set(l.stop_id, [...(by.get(l.stop_id) ?? []), l.tag]);
    return by;
  } catch {
    return null;
  }
}

/** A server without hampers (before 0150) says there's no such column. It still has the bags. */
async function bagRows() {
  const all = await supabase.from("bags").select("id, order_id, tag_id, seq, custody, hamper");
  return all.error?.code === "42703" ? supabase.from("bags").select("id, order_id, tag_id, seq, custody") : all;
}

export async function loadLiveOps(): Promise<LiveLoad> {
  if (!supabaseConfigured()) return { mode: "offline" };
  try {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    // Signed out and out of signal look the same here except for the error.
    if (!user && userError && userError.name !== "AuthSessionMissingError") return { mode: "error", message: OFFLINE };
    if (!user) return { mode: "offline" };

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("full_name, is_driver, is_washhq, is_admin")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) return { mode: "error", message: saidWhy(profileError, NO_ROUTE) };

    const roles = {
      driver: profile?.is_driver === true,
      washhq: profile?.is_washhq === true,
      admin: profile?.is_admin === true,
    };
    if (roles.washhq) void usePlant.getState().load();
    const today = ocToday();
    const horizon = addDays(today, 7);

    const [stopsRes, bagsRes, scansRes, driversRes, online, loads] = await Promise.all([
      supabase
        .from("stops")
        .select("*")
        .gte("service_date", today)
        .lte("service_date", horizon)
        .order("seq"),
      bagRows(),
      supabase.from("stop_scans").select("stop_id, tag_id"),
      roles.admin
        ? supabase.from("profiles").select("id, full_name").eq("is_driver", true)
        : Promise.resolve({ data: [], error: null }),
      roles.admin ? onlineDriverIds() : Promise.resolve([]),
      roles.driver ? carLoads() : null,
    ]);

    if (stopsRes.error) return { mode: "error", message: saidWhy(stopsRes.error, NO_ROUTE) };
    if (bagsRes.error) return { mode: "error", message: saidWhy(bagsRes.error, NO_ROUTE) };

    const tags = new Map<string, string[]>();
    for (const scan of scansRes.data ?? []) {
      const list = tags.get(scan.stop_id as string) ?? [];
      list.push(scan.tag_id as string);
      tags.set(scan.stop_id as string, list);
    }

    const rows = (stopsRes.data ?? []) as StopRecord[];
    const booked = await bookedOrders([...new Set(rows.flatMap((row) => (row.order_id ? [row.order_id] : [])))]);

    const stops: StopRow[] = rows.map((row) => ({
      id: row.id,
      serviceDate: String(row.service_date).slice(0, 10),
      seq: row.seq,
      kind: row.kind,
      status: row.status,
      assignedDriverId: row.assigned_driver_id,
      acceptedAt: row.accepted_at ?? null,
      orderId: row.order_id,
      // Either kind of store order keeps its stores before its door.
      retailOrderId: row.retail_order_id ?? row.shop_order_id ?? null,
      shopOrderId: row.shop_order_id ?? null,
      customerName: row.customer_name,
      address: row.address_line,
      ...liveStopPoint(row),
      coordSource: row.coord_source,
      routeId: row.route_id ?? undefined,
      expectedBagCount: row.expected_bag_count ?? undefined,
      parcelCount: row.parcel_count ?? undefined,
      partner: row.partner ?? undefined,
      notes: row.notes ?? undefined,
      proofPhotoPath: row.proof_photo_path,
      exception: row.exception,
      exceptionNote: row.exception_note,
      scannedTags: tags.get(row.id) ?? [],
      loadedTags: loads && row.kind === "laundry_return" && row.assigned_driver_id === user.id ? loads.get(row.id) ?? [] : undefined,
      preferences: (row.order_id ? booked.get(row.order_id)?.preferences : null) ?? undefined,
      windowLabel: row.kind === "laundry_pickup" && row.order_id ? pickupWindowAt(booked.get(row.order_id)?.scheduled_for ?? "")?.label : undefined,
    }));

    const bags: BagRow[] = (bagsRes.data ?? []).map((row) => ({
      id: row.id as string,
      orderId: row.order_id as string,
      tagId: row.tag_id as string,
      hamper: "hamper" in row ? (row.hamper as string | null) : null,
      seq: row.seq as number,
      custody: row.custody as BagCustody,
    }));

    const drivers: StaffProfile[] = roles.admin
      ? (driversRes.data ?? []).map((row) => ({
          id: row.id as string,
          name: (row.full_name as string | null) || "Driver",
          online: online.includes(row.id as string),
        }))
      : [];

    return {
      mode: "live",
      world: { stops, bags },
      userId: user.id,
      driverName: profile?.full_name || "Driver",
      roles,
      drivers,
    };
  } catch (e) {
    return { mode: "error", message: saidWhy(e, NO_ROUTE) };
  }
}

const NO_ROUTE = "Your route didn't load. Try again.";

export type CountResult =
  /** The count is saved and the charge went to Stripe. */
  | { status: "charged"; message: string | null }
  /** The count is saved. The card needs the customer. */
  | { status: "payment_needed"; message: string }
  /** The server did not confirm a save. The bags must not move on. */
  | { status: "not_saved"; message: string };

const NOT_SAVED = "The count was not saved.";
/** No reply we can trust. The count may be saved and the card charged. Sending the same count again is safe. */
const NOT_CONFIRMED = "We couldn't confirm the count or the charge. Check your connection, then send the same count again.";

/** Records WashHQ's count, which charges the card. Only the server's own answer counts as saved. */
export async function submitBagCount(orderId: string, bagCount: number): Promise<CountResult> {
  try {
    const { data, error } = await supabase.functions.invoke("stripe-record-bag-count", { body: { orderId, bagCount } });
    let body = (data ?? null) as { ok?: boolean; code?: string; message?: string; countSaved?: boolean } | null;
    const failed = error as { name?: string; message?: string; context?: unknown } | null;
    // On a 4xx or 5xx the reply is on the error, not in data.
    if (!body && failed?.context instanceof Response) {
      body = await (failed.context.json() as Promise<typeof body>).catch(() => null);
    }
    if (body?.countSaved === true || body?.code === "payment_needed" || body?.code === "authentication_required") {
      return { status: "payment_needed", message: body.message ?? "Counted. The card needs the customer. Keep washing." };
    }
    if (failed || body?.ok !== true) {
      // The server checks this before it touches the order, so it is the one refusal that means no charge.
      if (body?.code === "not_configured") {
        return { status: "not_saved", message: `${NOT_SAVED} Payments aren't set up, so nothing was charged.` };
      }
      if (/no saved payment method/i.test(body?.message ?? "")) {
        return { status: "not_saved", message: `${NOT_SAVED} This customer has no card on file, so nothing was charged. Keep the bags here and call us.` };
      }
      const status = failed?.context instanceof Response ? failed.context.status : 200;
      if (body?.ok !== false || status >= 500) return { status: "not_saved", message: NOT_CONFIRMED };
      // A refusal can mean an earlier count was already charged, so its own words are all we say.
      return { status: "not_saved", message: `${NOT_SAVED} ${body.message ?? "Try again."}` };
    }
    // The server's note here is for engineers. The screen has its own words for a count that went through.
    return { status: "charged", message: body.message && !/webhook/i.test(body.message) ? body.message : null };
  } catch {
    return { status: "not_saved", message: NOT_CONFIRMED };
  }
}

export function dbError(error: { message?: string; code?: string } | null, ignoreUnique = false): string | null {
  if (!error) return null;
  if (ignoreUnique && error.code === "23505") return null;
  return saidWhy(error);
}
