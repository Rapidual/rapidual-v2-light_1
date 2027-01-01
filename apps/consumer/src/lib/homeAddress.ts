import type { Address } from "@rapidual/shared";
import { canBookAddress } from "@/components/booking/model";

export type HomeAddressView =
  | { status: "loading" }
  | { status: "error" }
  | { status: "empty" }
  | { status: "ready"; id: string; label: string; line1: string; lat: number; lng: number };

/**
 * Prefer the first bookable saved address (the booking default).
 * Any other saved row is still a real address. Nothing is invented.
 */
export function defaultSavedAddress(rows: readonly Address[]): Address | null {
  return rows.find(canBookAddress) ?? rows[0] ?? null;
}

/** `null` from the addresses query is an error, not an empty list and not a placeholder. */
export function toHomeAddress(rows: Address[] | null): HomeAddressView {
  if (rows === null) return { status: "error" };
  const chosen = defaultSavedAddress(rows);
  if (!chosen) return { status: "empty" };
  return {
    status: "ready",
    id: chosen.id,
    label: chosen.label,
    line1: chosen.line1,
    lat: chosen.lat,
    lng: chosen.lng,
  };
}
