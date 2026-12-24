import { normalizeZip } from "./zip.ts";

/**
 * Pilot service area, set by Thomas 2026-12-10: 21 residential ZIPs, six cities.
 * To grow the area, add a ZIP here and to `service_area_zips`. No screen changes.
 * Excluded on purpose: PO-box-only ZIPs such as 92628 and 92615.
 * The database table is the booking authority; this constant is the client cache.
 */
export const SERVICE_AREA_ZIPS = {
  Irvine: ["92602", "92603", "92604", "92606", "92612", "92614", "92617", "92618", "92620"],
  "Newport Beach": ["92660", "92661", "92662", "92663"],
  "Corona del Mar": ["92625"],
  "Newport Coast": ["92657"],
  "Costa Mesa": ["92626", "92627"],
  "Huntington Beach": ["92646", "92647", "92648", "92649"],
} as const satisfies Record<string, readonly string[]>;

export type ServiceAreaCity = keyof typeof SERVICE_AREA_ZIPS;

/** Sorted unique 5-digit pilot ZIPs. */
export const PILOT_ZIPS: readonly string[] = Object.freeze(
  [...new Set(Object.values(SERVICE_AREA_ZIPS).flat())].sort(),
);

const ZIP_TO_CITY: ReadonlyMap<string, ServiceAreaCity> = new Map(
  Object.entries(SERVICE_AREA_ZIPS).flatMap(([city, zips]) =>
    zips.map((zip) => [zip, city as ServiceAreaCity] as const),
  ),
);

/** True only for an exact 5-digit pilot ZIP. Does not normalize. */
export function isPilotZip(zip: unknown): boolean {
  return typeof zip === "string" && ZIP_TO_CITY.has(zip);
}

/** True when the value normalizes to a pilot ZIP. */
export function isInServiceArea(zip: string): boolean {
  const normalized = normalizeZip(zip);
  return normalized != null && ZIP_TO_CITY.has(normalized);
}

export function serviceAreaCity(zip: string): ServiceAreaCity | undefined {
  const normalized = normalizeZip(zip);
  if (!normalized) return undefined;
  return ZIP_TO_CITY.get(normalized);
}

/** "Irvine, Newport Beach, ... and Huntington Beach" */
export function serviceAreaCityList(): string {
  const cities = Object.keys(SERVICE_AREA_ZIPS);
  if (cities.length <= 1) return cities[0] ?? "";
  const head = cities.slice(0, -1);
  const last = cities[cities.length - 1] ?? "";
  return `${head.join(", ")} and ${last}`;
}
