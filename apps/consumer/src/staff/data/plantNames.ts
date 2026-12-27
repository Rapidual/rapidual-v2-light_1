import { supabase } from "@/lib/supabase";
import { isRow } from "./driverPay";

/** Whose laundry each order is. Null when it didn't load. */
export async function fetchPlantNames(): Promise<ReadonlyMap<string, string> | null> {
  try {
    const { data, error } = await supabase.rpc("plant_names");
    return error || !Array.isArray(data) ? null : new Map(data.filter(isRow).flatMap((r) => (typeof r.order_id === "string" && typeof r.name === "string" ? [[r.order_id, r.name] as const] : [])));
  } catch {
    return null;
  }
}
