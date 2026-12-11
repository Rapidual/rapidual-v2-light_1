import { isRoutableCoordinate } from "@rapidual/logistics-engine";
import { supabaseConfigured } from "@/data/ops";
import { supabase } from "@/lib/supabase";

export interface WashHqPoint {
  lat: number;
  lng: number;
  addressLine: string | null;
}

export type WashHqLoad =
  | { status: "unconfigured" }
  | { status: "missing" }
  | { status: "ready"; point: WashHqPoint }
  | { status: "error"; message: string };

function readPoint(value: unknown): WashHqPoint | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const lat = row.lat;
  const lng = row.lng;
  const addressLine = row.address_line;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (!(addressLine == null || typeof addressLine === "string")) return null;
  return { lat, lng, addressLine: addressLine ?? null };
}

/** The washhq row from public.depots. Null coordinates are "not set", not a default pin. */
export async function loadWashHq(): Promise<WashHqLoad> {
  if (!supabaseConfigured()) return { status: "unconfigured" };
  const { data, error } = await supabase.from("depots").select("lat, lng, address_line").eq("id", "washhq").maybeSingle();
  if (error) return { status: "error", message: error.message };
  if (!data) return { status: "missing" };
  const point = readPoint(data);
  if (!point || !isRoutableCoordinate(point.lat, point.lng)) return { status: "missing" };
  return { status: "ready", point };
}
