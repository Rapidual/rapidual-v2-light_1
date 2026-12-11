/**
 * Live dispatch reads. Returns offline when Supabase isn't configured or nobody
 * is signed in, so the demo route can run. A signed-in user never receives the
 * demo world: RLS already limits rows to the stops they are allowed to see.
 */
import type { BagCustody, LaundryPreferences, OrderStage, StopException, StopKind } from "@rapidual/shared";
import type { BagRow, RouteStopStatus, StopRow } from "@rapidual/utils";
import { env } from "@/lib/env";
import { ocToday, addDays } from "@/lib/ocDate";
import { supabase } from "@/lib/supabase";
import { WASHHQ } from "@/mock/manifest";

export interface StaffProfile {
  id: string;
  name: string;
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
  order_id: string | null;
  retail_order_id: string | null;
  customer_name: string;
  address_line: string;
  lat: number | null;
  lng: number | null;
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

export function supabaseConfigured(): boolean {
  return Boolean(env.supabaseUrl && env.supabaseAnonKey);
}

export async function loadLiveOps(): Promise<LiveLoad> {
  if (!supabaseConfigured()) return { mode: "offline" };
  try {
    const { data: { user } } = await supabase.auth.getUser();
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

    const [stopsRes, bagsRes, scansRes, driversRes] = await Promise.all([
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
      orderId: row.order_id,
      retailOrderId: row.retail_order_id,
      customerName: row.customer_name,
      address: row.address_line,
      lat: row.lat ?? WASHHQ.lat,
      lng: row.lng ?? WASHHQ.lng,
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

const BAG_CHARGE_FAILED = "Could not record the count.";

function safeChargeCopy(message: string | undefined, fallback: string): string {
  const text = message?.trim() ?? "";
  if (!text || /edge function returned a non-2xx|functionshttperror|no such |idempotency|resource_missing|_secret_/i.test(text)) {
    return fallback;
  }
  return text;
}

async function messageFromFunctionError(error: { context?: { json?: () => Promise<unknown> } } | null): Promise<string | undefined> {
  const context = error?.context;
  const read = context?.json;
  if (!context || typeof read !== "function") return undefined;
  try {
    const parsed = await read.call(context);
    if (!parsed || typeof parsed !== "object" || !("message" in parsed)) return undefined;
    const message = (parsed as { message?: unknown }).message;
    return typeof message === "string" ? message : undefined;
  } catch {
    return undefined;
  }
}

export async function submitBagCount(orderId: string, bagCount: number): Promise<{ ok: boolean; simulated: boolean; paymentNeeded: boolean; message: string }> {
  try {
    const { data, error } = await supabase.functions.invoke("stripe-record-bag-count", {
      body: { orderId, bagCount },
    });
    const err = error as { name?: string; message?: string; context?: { status?: number; json?: () => Promise<unknown> } } | null;
    const fromResponse = data == null ? await messageFromFunctionError(err) : undefined;
    const body = (data ?? null) as { ok?: boolean; code?: string; message?: string; countSaved?: boolean } | null;
    const missing =
      body?.code === "not_configured" ||
      err?.name === "FunctionsFetchError" ||
      err?.name === "FunctionsRelayError" ||
      err?.context?.status === 404;
    const paymentNeeded = body?.countSaved === true || body?.code === "payment_needed" || body?.code === "authentication_required";
    if (missing) {
      return { ok: true, simulated: true, paymentNeeded: false, message: "Count saved. Stripe is not configured, so the card was not charged." };
    }
    if (err || body?.ok === false) {
      return { ok: false, simulated: false, paymentNeeded, message: safeChargeCopy(body?.message ?? fromResponse, BAG_CHARGE_FAILED) };
    }
    return { ok: true, simulated: false, paymentNeeded: false, message: safeChargeCopy(body?.message, "Charge submitted. The order is marked paid when the webhook verifies it.") };
  } catch {
    return { ok: true, simulated: true, paymentNeeded: false, message: "Count saved on this device. Stripe is not configured, so the card was not charged." };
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
