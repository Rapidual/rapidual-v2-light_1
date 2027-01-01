import { keep } from "@/lib/lastSeen";
import type { Address } from "@rapidual/shared";
import { normalizeZip } from "@rapidual/shared";
import { supabase } from "./supabase";
import { currentUserId, isLive, ownerId } from "./live";
import { saidWhy } from "@/lib/saidWhy";
import { see } from "@/lib/seen";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAddressId(id: string): boolean {
  return UUID.test(id);
}

type DbError = { code?: string; message?: string; details?: string };

export type PersistAddressResult =
  | { ok: true; id: string }
  | { ok: false; code: string | null; message: string };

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
  verified_source: string | null;
  geocoded_lat: number | null;
  geocoded_lng: number | null;
  mapbox_id: string | null;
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
    verifiedSource: row.verified_source === "mapbox_search" ? "mapbox_search" : undefined,
    geocodedLat: row.geocoded_lat ?? undefined,
    geocodedLng: row.geocoded_lng ?? undefined,
    mapboxId: row.mapbox_id ?? undefined,
  };
}

/** Saved addresses for the signed-in member. Null when the app is offline. */
export async function fetchAddresses(): Promise<Address[] | null> {
  const uid = await ownerId();
  if (!uid) return null;
  const { data, error } = await supabase
    .from("addresses")
    .select("id, label, line1, line2, city, state, zip, lat, lng, route_id, verified_source, geocoded_lat, geocoded_lng, mapbox_id")
    .eq("user_id", uid)
    .order("created_at", { ascending: true })
    .setHeader(...keep);
  if (error || !data) return null;
  // Whichever screen asked, Account shows this list the moment it opens.
  return see("addresses", data.map((row) => fromRow(row as Parameters<typeof fromRow>[0])));
}

/**
 * Missing route ids are the only insert error we retry. A service-area
 * rejection, a bad ZIP, or a network error is returned to the caller.
 */
export function isMissingRouteError(error: DbError): boolean {
  if (error.code !== "23503") return false;
  const text = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return text.includes("route_id") || text.includes("addresses_route_id_fkey");
}

/**
 * Ensures the address exists in `addresses` and returns its uuid.
 * The ZIP is stored normalized. Offline and rejected saves return the error.
 */
export async function persistAddress(addr: Address): Promise<PersistAddressResult> {
  const uid = await currentUserId();
  if (!uid || !(await isLive())) {
    return {
      ok: false,
      code: "offline",
      message: "Couldn't save that address. Check your connection and try again.",
    };
  }
  if (isAddressId(addr.id)) return { ok: true, id: addr.id };

  const zip = normalizeZip(addr.zip);
  if (!zip) {
    return { ok: false, code: "23514", message: "Enter a 5-digit ZIP." };
  }

  const row = {
    user_id: uid,
    label: addr.label || "Home",
    line1: addr.line1,
    line2: addr.line2 ?? null,
    city: addr.city,
    state: addr.state || "CA",
    zip,
    lat: addr.lat,
    lng: addr.lng,
    route_id: addr.routeId ?? null,
    verified_source: addr.verifiedSource ?? null,
    geocoded_lat: addr.geocodedLat ?? null,
    geocoded_lng: addr.geocodedLng ?? null,
    mapbox_id: addr.mapboxId ?? null,
  };

  let { data, error } = await supabase.from("addresses").insert(row).select("id").single();
  if (error && row.route_id && isMissingRouteError(error)) {
    ({ data, error } = await supabase
      .from("addresses")
      .insert({ ...row, route_id: null })
      .select("id")
      .single());
  }
  if (error || !data) {
    return {
      ok: false,
      code: error?.code ?? null,
      message: saidWhy(error, "Couldn't save that address. Try again."),
    };
  }
  return { ok: true, id: String(data.id) };
}

/** Null when it's gone, or what to say. The server keeps one an order is still using. */
export async function removeAddress(id: string): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("remove_address", { p_address: id });
    return !error ? null : error.hint === "said" ? error.message : "That didn't work. Try again.";
  } catch {
    return "You're offline. Nothing changed.";
  }
}
