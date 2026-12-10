// Pilot service area, set by Thomas 2026-12-10: 21 residential ZIPs, six cities.
// Excluded on purpose: PO-box-only ZIPs such as 92628 and 92615.

export const SERVICE_AREA_ZIPS = {
  Irvine: ["92602", "92603", "92604", "92606", "92612", "92614", "92617", "92618", "92620"],
  "Newport Beach": ["92660", "92661", "92662", "92663"],
  "Corona del Mar": ["92625"],
  "Newport Coast": ["92657"],
  "Costa Mesa": ["92626", "92627"],
  "Huntington Beach": ["92646", "92647", "92648", "92649"],
} as const satisfies Record<string, readonly string[]>;

export type ServiceAreaCity = keyof typeof SERVICE_AREA_ZIPS;

const ZIP_TO_CITY: ReadonlyMap<string, ServiceAreaCity> = new Map(
  Object.entries(SERVICE_AREA_ZIPS).flatMap(([city, zips]) =>
    zips.map((zip) => [zip, city as ServiceAreaCity] as const),
  ),
);

/** 5-digit ZIP only (drops ZIP+4). */
export function normalizeZip(zip: string): string {
  return zip.trim().slice(0, 5);
}

export function isInServiceArea(zip: string): boolean {
  return ZIP_TO_CITY.has(normalizeZip(zip));
}

export function serviceAreaCity(zip: string): ServiceAreaCity | undefined {
  return ZIP_TO_CITY.get(normalizeZip(zip));
}
