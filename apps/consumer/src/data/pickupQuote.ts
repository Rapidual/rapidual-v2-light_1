import { supabase } from "@/lib/supabase";

/**
 * Minutes until a driver could be here, before they ask. Only a live answer from the map
 * counts. Anything else is null, and the screen then says nothing about minutes.
 * The contract is quote-pickup-eta in docs/routing-api.md (#168).
 */
export function readPickupEta(data: unknown): number | null {
  const r = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  const min = r.pickupEtaMin;
  return r.contract === "routing.v1" && r.pickupEtaSource === "mapbox" && typeof min === "number" && Number.isInteger(min) && min > 0 && min < 180 ? min : null;
}

export async function fetchPickupEta(addressId: string): Promise<number | null> {
  try {
    const { data, error } = await supabase.functions.invoke("quote-pickup-eta", { body: { address_id: addressId } });
    return error ? null : readPickupEta(data);
  } catch {
    return null;
  }
}
