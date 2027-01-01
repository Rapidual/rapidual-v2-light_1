import { WASHHQ_PLACEHOLDER } from "../constants.ts";
import type { RoutingStop, Vehicle } from "../types.ts";

/** Approximate centroids inside each pilot ZIP. Fixtures, not customer addresses. */
export const ZIP_POINTS: Record<string, { lat: number; lng: number; city: string }> = {
  "92602": { lat: 33.7385, lng: -117.7682, city: "Irvine" },
  "92603": { lat: 33.6554, lng: -117.7688, city: "Irvine" },
  "92604": { lat: 33.6876, lng: -117.8081, city: "Irvine" },
  "92606": { lat: 33.6981, lng: -117.8254, city: "Irvine" },
  "92612": { lat: 33.6502, lng: -117.8384, city: "Irvine" },
  "92614": { lat: 33.6846, lng: -117.8412, city: "Irvine" },
  "92617": { lat: 33.6432, lng: -117.8421, city: "Irvine" },
  "92618": { lat: 33.6698, lng: -117.7604, city: "Irvine" },
  "92620": { lat: 33.7104, lng: -117.7655, city: "Irvine" },
  "92660": { lat: 33.6184, lng: -117.9002, city: "Newport Beach" },
  "92661": { lat: 33.6051, lng: -117.8704, city: "Newport Beach" },
  "92662": { lat: 33.6002, lng: -117.9008, city: "Newport Beach" },
  "92663": { lat: 33.6248, lng: -117.9251, city: "Newport Beach" },
  "92625": { lat: 33.5974, lng: -117.8695, city: "Corona del Mar" },
  "92657": { lat: 33.5752, lng: -117.8401, city: "Newport Coast" },
  "92626": { lat: 33.6798, lng: -117.9102, city: "Costa Mesa" },
  "92627": { lat: 33.6595, lng: -117.9108, city: "Costa Mesa" },
  "92646": { lat: 33.6782, lng: -117.9904, city: "Huntington Beach" },
  "92647": { lat: 33.7201, lng: -117.9902, city: "Huntington Beach" },
  "92648": { lat: 33.6748, lng: -118.0004, city: "Huntington Beach" },
  "92649": { lat: 33.7295, lng: -118.0402, city: "Huntington Beach" },
};

export const PILOT_DEPOT = WASHHQ_PLACEHOLDER;

/** Fixture store point used by the OC pilot day. */
export const PILOT_STORE = { lat: 33.6905, lng: -117.886 } as const;

export const PILOT_VEHICLE: Vehicle = {
  bags: 40,
  parcels: 16,
  shiftStartMin: 8 * 60,
  shiftEndMin: 18 * 60,
};

function point(zip: string) {
  const found = ZIP_POINTS[zip];
  if (!found) throw new Error(`no fixture for ${zip}`);
  return found;
}

/** Mixed driver-day across the 21 pilot ZIPs: pickups, returns, one store order. */
export function ocPilotDay(): { serviceDate: string; stops: RoutingStop[] } {
  const zips = Object.keys(ZIP_POINTS).sort();
  const stops: RoutingStop[] = [];
  zips.forEach((zip, index) => {
    const here = point(zip);
    const seq = index + 1;
    if (index % 3 === 0) {
      stops.push({
        id: `ret-${zip}`,
        kind: "laundry_return",
        lat: here.lat,
        lng: here.lng,
        units: 2,
        orderId: `ord-ret-${zip}`,
        windowStartMin: 8 * 60,
        windowEndMin: 12 * 60,
        seq,
        zip,
      });
    } else if (index % 3 === 1) {
      stops.push({
        id: `pu-${zip}`,
        kind: "laundry_pickup",
        lat: here.lat + 0.002,
        lng: here.lng - 0.002,
        units: 2,
        orderId: `ord-pu-${zip}`,
        windowStartMin: 11 * 60,
        windowEndMin: 14 * 60,
        seq,
        zip,
      });
    } else {
      stops.push({
        id: `store-${zip}`,
        kind: "retail_store_pickup",
        lat: PILOT_STORE.lat,
        lng: PILOT_STORE.lng,
        units: 1,
        retailOrderId: `retail-${zip}`,
        retailerId: "target",
        windowStartMin: 9 * 60,
        windowEndMin: 17 * 60,
        seq,
        zip,
      });
      stops.push({
        id: `drop-${zip}`,
        kind: "retail_dropoff",
        lat: here.lat,
        lng: here.lng,
        units: 1,
        retailOrderId: `retail-${zip}`,
        windowStartMin: 9 * 60,
        windowEndMin: 17 * 60,
        seq: seq + 50,
        zip,
      });
    }
  });
  return { serviceDate: "2026-12-28", stops };
}

/** Newport Coast route ZIPs. Fixture centroids, not booked customer addresses. */
export const NEWPORT_COAST_ROUTE_ID = "oc-newport-coast" as const;
export const NEWPORT_DEC31_DATE = "2026-12-31" as const;
export const NEWPORT_COAST_ZIPS = ["92625", "92657", "92660", "92661", "92662", "92663"] as const;

/**
 * One-time Newport Beach pickup on Thursday, December 31.
 * ZIP centroids only. Each stop carries a fixture unit of 1, not a booked bag count.
 * No booking window is invented. Returns for this day are Monday, January 4.
 */
export function newportDec31Day(): { serviceDate: string; routeId: string; stops: RoutingStop[] } {
  const stops = NEWPORT_COAST_ZIPS.map((zip, index) => {
    const here = point(zip);
    return {
      id: `nb-pu-${zip}`,
      kind: "laundry_pickup" as const,
      lat: here.lat,
      lng: here.lng,
      units: 1,
      orderId: `fixture-nb-${zip}`,
      seq: index + 1,
      zip,
    };
  });
  return { serviceDate: NEWPORT_DEC31_DATE, routeId: NEWPORT_COAST_ROUTE_ID, stops };
}
