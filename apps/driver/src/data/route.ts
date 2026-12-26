import AsyncStorage from "@react-native-async-storage/async-storage";
import { pacificDate, type BagCustody, type StopException, type StopKind } from "@rapidual/shared";
import type { RouteStopStatus } from "@rapidual/utils";
import { supabaseConfigured } from "../env";
import { saidWhy } from "../saidWhy";
import { supabase } from "../supabase";
import type { DriverBag, DriverStop, DriverWorld, WashHqPoint } from "../types";

const CACHE_KEY = "rapidual.driver.route";

interface StopRecord {
  id: string;
  service_date: string;
  seq: number;
  kind: StopKind;
  status: RouteStopStatus;
  assigned_driver_id: string | null;
  order_id: string | null;
  customer_name: string;
  address_line: string;
  lat: number | null;
  lng: number | null;
  coord_source: string | null;
  expected_bag_count: number | null;
  parcel_count: number | null;
  notes: string | null;
  proof_photo_path: string | null;
  exception: StopException | null;
  route_id: string | null;
}

export interface RouteLoad {
  world: DriverWorld;
  driverName: string;
  isDriver: boolean;
  isWashhq: boolean;
  fromCache: boolean;
  error: string | null;
}

function livePoint(row: StopRecord): { lat: number | null; lng: number | null } {
  if (row.coord_source === "legacy_default") return { lat: null, lng: null };
  return { lat: row.lat, lng: row.lng };
}

async function readCache(userId: string): Promise<DriverWorld | null> {
  try {
    const raw = await AsyncStorage.getItem(`${CACHE_KEY}.${userId}`);
    if (!raw) return null;
    return JSON.parse(raw) as DriverWorld;
  } catch {
    return null;
  }
}

async function writeCache(userId: string, world: DriverWorld): Promise<void> {
  await AsyncStorage.setItem(`${CACHE_KEY}.${userId}`, JSON.stringify(world));
}

export async function loadDriverRoute(userId: string): Promise<RouteLoad> {
  const cached = await readCache(userId);
  if (!supabaseConfigured()) {
    return {
      world: cached ?? { stops: [], bags: [] },
      driverName: "Driver",
      isDriver: true,
      isWashhq: false,
      fromCache: Boolean(cached),
      error: cached ? "You're offline. This is your last saved route." : "You're offline, and this phone has no saved route yet.",
    };
  }
  try {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("full_name, is_driver, is_washhq, is_admin")
      .eq("id", userId)
      .maybeSingle();
    if (profileError) throw profileError;
    const isDriver = profile?.is_driver === true;
    const isWashhq = profile?.is_washhq === true || profile?.is_admin === true;
    const today = pacificDate();
    const [stopsRes, bagsRes, scansRes] = await Promise.all([
      supabase.from("stops").select("*").eq("service_date", today).eq("assigned_driver_id", userId).order("seq"),
      supabase.from("bags").select("id, order_id, tag_id, custody"),
      supabase.from("stop_scans").select("stop_id, tag_id"),
    ]);
    if (stopsRes.error) throw stopsRes.error;
    if (bagsRes.error) throw bagsRes.error;

    const tags = new Map<string, string[]>();
    for (const scan of scansRes.data ?? []) {
      const list = tags.get(scan.stop_id as string) ?? [];
      list.push(scan.tag_id as string);
      tags.set(scan.stop_id as string, list);
    }

    const stops: DriverStop[] = ((stopsRes.data ?? []) as StopRecord[]).map((row) => ({
      id: row.id,
      serviceDate: String(row.service_date).slice(0, 10),
      seq: row.seq,
      kind: row.kind,
      status: row.status,
      assignedDriverId: row.assigned_driver_id,
      orderId: row.order_id,
      customerName: row.customer_name,
      address: row.address_line,
      ...livePoint(row),
      coordSource: row.coord_source,
      expectedBagCount: row.expected_bag_count,
      parcelCount: row.parcel_count,
      notes: row.notes,
      proofPhotoPath: row.proof_photo_path,
      exception: row.exception,
      scannedTags: tags.get(row.id) ?? [],
      routeId: row.route_id,
    }));
    const bags: DriverBag[] = (bagsRes.data ?? []).map((row) => ({
      id: row.id as string,
      orderId: row.order_id as string,
      tagId: row.tag_id as string,
      custody: row.custody as BagCustody,
    }));
    const world = { stops, bags };
    await writeCache(userId, world);
    return {
      world,
      driverName: (profile?.full_name as string | null) || "Driver",
      isDriver,
      isWashhq,
      fromCache: false,
      error: null,
    };
  } catch (error) {
    return {
      world: cached ?? { stops: [], bags: [] },
      driverName: "Driver",
      isDriver: true,
      isWashhq: false,
      fromCache: Boolean(cached),
      error: cached ? "You're offline. This is your last saved route." : saidWhy(error, "Your route didn't load. Try again."),
    };
  }
}

export async function loadWashHq(): Promise<WashHqPoint | null> {
  if (!supabaseConfigured()) return null;
  const { data, error } = await supabase.from("depots").select("lat, lng, address_line, is_placeholder").eq("id", "washhq").maybeSingle();
  if (error || !data) return null;
  if (typeof data.lat !== "number" || typeof data.lng !== "number") return null;
  return {
    lat: data.lat,
    lng: data.lng as number,
    addressLine: typeof data.address_line === "string" ? data.address_line : null,
    placeholder: data.is_placeholder !== false,
  };
}
