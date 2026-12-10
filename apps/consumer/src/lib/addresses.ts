import type { Address } from "@rapidual/shared";
import { supabase } from "./supabase";
import { currentUserId, isLive } from "./live";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAddressId(id: string): boolean {
  return UUID.test(id);
}

function fromRow(row: {
  id: string;
  label: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  zip: string;
  lat: number;
  lng: number;
  route_id: string | null;
}): Address {
  return {
    id: row.id,
    label: row.label,
    line1: row.line1,
    line2: row.line2 ?? undefined,
    city: row.city,
    state: row.state,
    zip: row.zip,
    lat: row.lat,
    lng: row.lng,
    routeId: row.route_id ?? undefined,
  };
}

/** Saved addresses for the signed-in member. Null when the app is offline. */
export async function fetchAddresses(): Promise<Address[] | null> {
  if (!(await isLive())) return null;
  const { data, error } = await supabase
    .from("addresses")
    .select("id, label, line1, line2, city, state, zip, lat, lng, route_id")
    .order("created_at", { ascending: true });
  if (error || !data) return null;
  return data.map((row) => fromRow(row as Parameters<typeof fromRow>[0]));
}

/**
 * Ensures the address exists in `addresses` and returns its uuid.
 * A uuid is returned as-is. A local id (the offline samples) is inserted.
 * Null when the app is offline or the insert fails.
 */
export async function persistAddress(addr: Address): Promise<string | null> {
  const uid = await currentUserId();
  if (!uid || !(await isLive())) return null;
  if (isAddressId(addr.id)) return addr.id;

  const row = {
    user_id: uid,
    label: addr.label || "Home",
    line1: addr.line1,
    line2: addr.line2 ?? null,
    city: addr.city,
    state: addr.state || "CA",
    zip: addr.zip,
    lat: addr.lat,
    lng: addr.lng,
    route_id: addr.routeId ?? null,
  };
  let { data, error } = await supabase.from("addresses").insert(row).select("id").single();
  if (error && row.route_id) {
    ({ data, error } = await supabase
      .from("addresses")
      .insert({ ...row, route_id: null })
      .select("id")
      .single());
  }
  if (error || !data) return null;
  return data.id as string;
}
