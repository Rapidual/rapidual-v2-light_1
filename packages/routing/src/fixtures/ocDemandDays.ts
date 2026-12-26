/**
 * Realistic Orange County demand days for shadow-mode solver replay.
 * ZIP centroids only. Not hosted bookings.
 */
import { expandVolume, STORED_PICKUP_WINDOWS } from "../capacity.ts";
import type { RoutingStop } from "../types.ts";
import { ocPilotDay, PILOT_STORE, ZIP_POINTS } from "./ocPilot.ts";
import { ocPilotVolume } from "./ocVolume.ts";

export type OcDemandDayId = "oc-pilot-day" | "oc-volume-day" | "oc-coast-day" | "oc-inland-day";

export interface OcDemandDay {
  id: OcDemandDayId;
  serviceDate: string;
  stops: RoutingStop[];
}

function point(zip: string) {
  const found = ZIP_POINTS[zip];
  if (!found) throw new Error(`no fixture for ${zip}`);
  return found;
}

function seqStops(stops: RoutingStop[]): RoutingStop[] {
  return stops.map((stop, index) => ({ ...stop, seq: stop.seq ?? index + 1 }));
}

/** Volume fixture expanded onto ZIP centroids. Monday 2026-12-28. */
export function ocVolumeDay(): OcDemandDay {
  return {
    id: "oc-volume-day",
    serviceDate: "2026-12-28",
    stops: seqStops(expandVolume(ocPilotVolume(), STORED_PICKUP_WINDOWS)),
  };
}

/** Coastal pickup and return day across Newport, Corona del Mar, and Huntington Beach. */
export function ocCoastDay(): OcDemandDay {
  const zips = ["92625", "92657", "92660", "92661", "92662", "92663", "92646", "92647", "92648", "92649"];
  const stops: RoutingStop[] = [];
  zips.forEach((zip, index) => {
    const here = point(zip);
    const seq = index + 1;
    if (index % 2 === 0) {
      stops.push({
        id: `coast-ret-${zip}`,
        kind: "laundry_return",
        lat: here.lat,
        lng: here.lng,
        units: 2,
        orderId: `coast-ret-${zip}`,
        windowStartMin: 8 * 60,
        windowEndMin: 12 * 60,
        seq,
        zip,
      });
    } else {
      stops.push({
        id: `coast-pu-${zip}`,
        kind: "laundry_pickup",
        lat: here.lat + 0.001,
        lng: here.lng - 0.001,
        units: 2,
        orderId: `coast-pu-${zip}`,
        windowStartMin: 11 * 60,
        windowEndMin: 14 * 60,
        seq,
        zip,
      });
    }
  });
  const storeZip = "92660";
  const drop = point(storeZip);
  stops.push({
    id: "coast-store-92660",
    kind: "retail_store_pickup",
    lat: PILOT_STORE.lat,
    lng: PILOT_STORE.lng,
    units: 1,
    retailOrderId: "coast-retail-92660",
    retailerId: "fixture-store",
    windowStartMin: 9 * 60,
    windowEndMin: 17 * 60,
    seq: 20,
    zip: storeZip,
  });
  stops.push({
    id: "coast-drop-92660",
    kind: "retail_dropoff",
    lat: drop.lat,
    lng: drop.lng,
    units: 1,
    retailOrderId: "coast-retail-92660",
    windowStartMin: 9 * 60,
    windowEndMin: 17 * 60,
    seq: 21,
    zip: storeZip,
  });
  return { id: "oc-coast-day", serviceDate: "2026-12-29", stops };
}

/** Inland Irvine and Costa Mesa mix with one shop delivery. */
export function ocInlandDay(): OcDemandDay {
  const zips = ["92602", "92603", "92604", "92606", "92612", "92614", "92617", "92618", "92620", "92626", "92627"];
  const stops: RoutingStop[] = [];
  zips.forEach((zip, index) => {
    const here = point(zip);
    const seq = index + 1;
    if (index % 3 === 0) {
      stops.push({
        id: `inland-ret-${zip}`,
        kind: "laundry_return",
        lat: here.lat,
        lng: here.lng,
        units: 3,
        orderId: `inland-ret-${zip}`,
        windowStartMin: 8 * 60,
        windowEndMin: 12 * 60,
        seq,
        zip,
      });
    } else if (index % 3 === 1) {
      stops.push({
        id: `inland-pu-${zip}`,
        kind: "laundry_pickup",
        lat: here.lat + 0.0015,
        lng: here.lng,
        units: 2,
        orderId: `inland-pu-${zip}`,
        windowStartMin: 14 * 60,
        windowEndMin: 18 * 60,
        seq,
        zip,
      });
    } else {
      stops.push({
        id: `inland-shop-store-${zip}`,
        kind: "retail_store_pickup",
        lat: PILOT_STORE.lat,
        lng: PILOT_STORE.lng,
        units: 1,
        shopOrderId: `inland-shop-${zip}`,
        storeId: "fixture-shop",
        windowStartMin: 10 * 60,
        windowEndMin: 17 * 60,
        seq,
        zip,
      });
      stops.push({
        id: `inland-shop-drop-${zip}`,
        kind: "retail_dropoff",
        lat: here.lat,
        lng: here.lng,
        units: 1,
        shopOrderId: `inland-shop-${zip}`,
        storeId: "fixture-shop",
        windowStartMin: 10 * 60,
        windowEndMin: 17 * 60,
        seq: seq + 40,
        zip,
      });
    }
  });
  return { id: "oc-inland-day", serviceDate: "2026-12-30", stops };
}

export function ocPilotDemandDay(): OcDemandDay {
  const day = ocPilotDay();
  return { id: "oc-pilot-day", serviceDate: day.serviceDate, stops: day.stops };
}

export const OC_DEMAND_DAY_IDS: OcDemandDayId[] = [
  "oc-pilot-day",
  "oc-volume-day",
  "oc-coast-day",
  "oc-inland-day",
];

export function ocDemandDay(id: string): OcDemandDay | null {
  if (id === "oc-pilot-day") return ocPilotDemandDay();
  if (id === "oc-volume-day") return ocVolumeDay();
  if (id === "oc-coast-day") return ocCoastDay();
  if (id === "oc-inland-day") return ocInlandDay();
  return null;
}

export function ocDemandDays(): OcDemandDay[] {
  return OC_DEMAND_DAY_IDS.map((id) => ocDemandDay(id)!);
}
