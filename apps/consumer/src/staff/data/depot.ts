import { isInsideServiceArea, isRoutableCoordinate } from "@rapidual/logistics-engine";
import { supabaseConfigured } from "@/staff/data/ops";
import { supabase } from "@/lib/supabase";
import { saidWhy } from "@/lib/saidWhy";

export interface WashHqPoint {
  lat: number;
  lng: number;
  addressLine: string | null;
  /** A stand-in until the real address is known. Fine for working out times, never for sending someone there. */
  placeholder: boolean;
}

export type WashHqLoad =
  | { status: "unconfigured" }
  | { status: "missing" }
  | { status: "outside"; point: WashHqPoint }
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
  return { lat, lng, addressLine: addressLine ?? null, placeholder: row.is_placeholder !== false };
}

/**
 * Ready only when the point is routable and inside the Orange County envelope
 * #48 exports. 0,0, out-of-range, and neighboring counties are not ready.
 */
export function classifyDepot(lat: number, lng: number): "ready" | "outside" | "unset" {
  if (!isRoutableCoordinate(lat, lng)) return "unset";
  if (!isInsideServiceArea(lat, lng)) return "outside";
  return "ready";
}

/** The washhq row from public.depots. Null coordinates are "not set", not a default pin. */
export async function loadWashHq(): Promise<WashHqLoad> {
  if (!supabaseConfigured()) return { status: "unconfigured" };
  const { data, error } = await supabase.from("depots").select("lat, lng, address_line, is_placeholder").eq("id", "washhq").maybeSingle();
  if (error) return { status: "error", message: saidWhy(error, "WashHQ's location didn't load.") };
  if (!data) return { status: "missing" };
  const point = readPoint(data);
  if (!point) return { status: "missing" };
  const kind = classifyDepot(point.lat, point.lng);
  if (kind === "outside") return { status: "outside", point };
  if (kind !== "ready") return { status: "missing" };
  return { status: "ready", point };
}
