/**
 * Live dispatch reads. Returns offline when Supabase isn't configured or nobody
 * is signed in. A signed-in user only receives the stops RLS allows.
 */
import type { BagCustody, LaundryPreferences, OrderStage, StopException, StopKind } from "@rapidual/shared";
import type { BagRow, RouteStopStatus, StopRow } from "@rapidual/utils";
import { env } from "@/lib/env";
import { ocToday, addDays } from "@/lib/ocDate";
import { onlineDriverIds } from "@/data/shifts";
import { supabase } from "@/lib/supabase";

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
  orders?: { preferences?: LaundryPreferences } | { preferences?: LaundryPreferences }[] | null;
}

function prefsOf(row: StopRecord): LaundryPreferences | undefined {
  const embedded = row.orders;
  const order = Array.isArray(embedded) ? embedded[0] : embedded;
  return order?.preferences;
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
    if (profileError) return { mode: "error", message: profileError.message };

    const roles = {
      driver: profile?.is_driver === true,
      washhq: profile?.is_washhq === true,
      admin: profile?.is_admin === true,
    };
    const today = ocToday();
    const horizon = addDays(today, 7);

    const [stopsRes, bagsRes, scansRes, driversRes, online] = await Promise.all([
      supabase
        .from("stops")
        .select("*, orders(preferences)")
        .gte("service_date", today)
        .lte("service_date", horizon)
        .order("seq"),
      supabase.from("bags").select("id, order_id, tag_id, seq, custody"),
      supabase.from("stop_scans").select("stop_id, tag_id"),
      roles.admin
        ? supabase.from("profiles").select("id, full_name").eq("is_driver", true)
        : Promise.resolve({ data: [], error: null }),
      roles.admin ? onlineDriverIds() : Promise.resolve([]),
    ]);

    if (stopsRes.error) return { mode: "error", message: stopsRes.error.message };
    if (bagsRes.error) return { mode: "error", message: bagsRes.error.message };

    const tags = new Map<string, string[]>();
    for (const scan of scansRes.data ?? []) {
      const list = tags.get(scan.stop_id as string) ?? [];
      list.push(scan.tag_id as string);
      tags.set(scan.stop_id as string, list);
    }

    const stops: StopRow[] = ((stopsRes.data ?? []) as StopRecord[]).map((row) => ({
      id: row.id,
      serviceDate: String(row.service_date).slice(0, 10),
      seq: row.seq,
      kind: row.kind,
      status: row.status,
      assignedDriverId: row.assigned_driver_id,
      acceptedAt: row.accepted_at ?? null,
      orderId: row.order_id,
      retailOrderId: row.retail_order_id,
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
      preferences: prefsOf(row),
    }));

    const bags: BagRow[] = (bagsRes.data ?? []).map((row) => ({
      id: row.id as string,
      orderId: row.order_id as string,
      tagId: row.tag_id as string,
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
    return { mode: "error", message: e instanceof Error ? e.message : "Could not load the route" };
  }
}

export type CountResult =
  /** The count is saved and the charge went to Stripe. */
  | { status: "charged"; message: string | null }
  /** The count is saved. The card needs the customer. */
  | { status: "payment_needed"; message: string }
  /** Nothing was saved. The bags must not move on. */
  | { status: "not_saved"; message: string };

const NOT_SAVED = "The count was not saved and nothing was charged.";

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
      const why = body?.code === "not_configured"
        ? "Payments aren't set up."
        : body?.ok === false && body.message ? body.message : "Couldn't reach Rapidual. Try again.";
      return { status: "not_saved", message: `${NOT_SAVED} ${why}` };
    }
    return { status: "charged", message: body.message ?? null };
  } catch {
    return { status: "not_saved", message: `${NOT_SAVED} Check your connection and try again.` };
  }
}

export function dbError(error: { message?: string; code?: string } | null, ignoreUnique = false): string | null {
  if (!error) return null;
  if (ignoreUnique && error.code === "23505") return null;
  return error.message ?? "Could not save that change";
}

export async function orderStage(orderId: string): Promise<OrderStage | null> {
  const { data } = await supabase.from("orders").select("stage").eq("id", orderId).maybeSingle();
  return (data?.stage as OrderStage | undefined) ?? null;
}
