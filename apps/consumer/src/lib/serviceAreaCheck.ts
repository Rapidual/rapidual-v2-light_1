import { normalizeZip } from "@rapidual/shared";
import { supabase } from "./supabase";
import { isLive } from "./live";

export type ServiceAreaDecision =
  | { ok: true; inServiceArea: true; zip: string; city: string | null; reason: "in_area" }
  | {
      ok: true;
      inServiceArea: false;
      zip: string;
      city: string | null;
      reason: "out_of_area" | "outside_bounds" | "invalid_zip";
    }
  | { ok: false; reason: "unavailable" };

function asDecision(value: unknown): ServiceAreaDecision | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const reason = row.reason;
  const zip = typeof row.zip === "string" ? row.zip : normalizeZip(String(row.zip ?? "")) ?? "";
  const city = typeof row.city === "string" ? row.city : null;
  if (reason === "in_area" && row.in_service_area === true && zip) {
    return { ok: true, inServiceArea: true, zip, city, reason: "in_area" };
  }
  if (reason === "out_of_area" || reason === "outside_bounds" || reason === "invalid_zip") {
    return { ok: true, inServiceArea: false, zip, city, reason };
  }
  return null;
}

/** Server allowlist. Fail closed when the check does not succeed. */
export async function checkServiceArea(
  zip: string,
  lat: number,
  lng: number,
): Promise<ServiceAreaDecision> {
  if (!(await isLive())) return { ok: false, reason: "unavailable" };
  const call = supabase.rpc("check_service_area", { p_zip: zip, p_lat: lat, p_lng: lng });
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error("timeout")), 8000);
  });
  try {
    const { data, error } = await Promise.race([call, timeout]);
    if (error) return { ok: false, reason: "unavailable" };
    return asDecision(data) ?? { ok: false, reason: "unavailable" };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
