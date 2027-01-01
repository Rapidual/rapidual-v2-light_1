import {
  OC_PILOT_10X_MIN_DRIVERS,
  OC_PILOT_10X_MIN_STOPS,
} from "../constants.ts";
import type { RoutingStop, Vehicle } from "../types.ts";
import { PILOT_DEPOT, PILOT_VEHICLE, ZIP_POINTS } from "./ocPilot.ts";

/** One driver per extra seat so the 10x day has 21 drivers across the 21 pilot ZIPs. */
export const OC_PILOT_10X_DRIVERS = 21;
/** 8 returns + 9 pickups + 4 store pairs = 25 stops per ZIP. */
export const OC_PILOT_10X_STOPS_PER_DRIVER = 25;
/**
 * Pickup bags on the 10x fixture. The live WashHQ default stays 80.
 * This figure only keeps the stress day from being held for intake.
 */
export const OC_PILOT_10X_INTAKE_BAGS = 400;

export const OC_PILOT_10X_DATE = "2026-12-28";

export interface OcPilot10xDay {
  serviceDate: string;
  depot: typeof PILOT_DEPOT;
  vehicle: Vehicle;
  intakeBags: number;
  drivers: { driverId: string; vehicle: Vehicle; homeZip: string }[];
  stops: RoutingStop[];
}

function point(zip: string) {
  const found = ZIP_POINTS[zip];
  if (!found) throw new Error(`no fixture for ${zip}`);
  return found;
}

/**
 * 10x Orange County pilot fixture: 525 stops, 21 drivers, 21 pilot ZIPs.
 * Centroids only. Not hosted bookings.
 */
export function ocPilot10xDay(): OcPilot10xDay {
  const zips = Object.keys(ZIP_POINTS).sort();
  const drivers = Array.from({ length: OC_PILOT_10X_DRIVERS }, (_, index) => ({
    driverId: `drv-${String(index).padStart(2, "0")}`,
    vehicle: PILOT_VEHICLE,
    homeZip: zips[index % zips.length]!,
  }));
  const stops: RoutingStop[] = [];
  drivers.forEach((driver, driverIndex) => {
    const zip = driver.homeZip;
    const here = point(zip);
    const prefix = `x${String(driverIndex).padStart(2, "0")}`;
    for (let i = 0; i < 8; i++) {
      stops.push({
        id: `${prefix}-ret-${i}`,
        kind: "laundry_return",
        lat: here.lat + i * 0.0012,
        lng: here.lng - i * 0.0008,
        units: 1,
        orderId: `${prefix}-ro-${i}`,
        windowStartMin: 8 * 60,
        windowEndMin: 12 * 60,
        seq: stops.length + 1,
        zip,
      });
    }
    for (let i = 0; i < 9; i++) {
      stops.push({
        id: `${prefix}-pu-${i}`,
        kind: "laundry_pickup",
        lat: here.lat - i * 0.0011,
        lng: here.lng + i * 0.0009,
        units: 1,
        orderId: `${prefix}-po-${i}`,
        windowStartMin: 11 * 60,
        windowEndMin: 15 * 60,
        seq: stops.length + 1,
        zip,
      });
    }
    for (let i = 0; i < 4; i++) {
      const retailOrderId = `${prefix}-r-${i}`;
      stops.push({
        id: `${prefix}-st-${i}`,
        kind: "retail_store_pickup",
        lat: 33.6905,
        lng: -117.886,
        units: 1,
        retailOrderId,
        retailerId: "target",
        windowStartMin: 9 * 60,
        windowEndMin: 17 * 60,
        seq: stops.length + 1,
        zip,
      });
      stops.push({
        id: `${prefix}-dr-${i}`,
        kind: "retail_dropoff",
        lat: here.lat + 0.002 + i * 0.0007,
        lng: here.lng + 0.002,
        units: 1,
        retailOrderId,
        windowStartMin: 9 * 60,
        windowEndMin: 17 * 60,
        seq: stops.length + 1,
        zip,
      });
    }
  });
  if (stops.length < OC_PILOT_10X_MIN_STOPS) {
    throw new Error(`10x fixture has ${stops.length} stops`);
  }
  if (drivers.length < OC_PILOT_10X_MIN_DRIVERS) {
    throw new Error(`10x fixture has ${drivers.length} drivers`);
  }
  return {
    serviceDate: OC_PILOT_10X_DATE,
    depot: PILOT_DEPOT,
    vehicle: PILOT_VEHICLE,
    intakeBags: OC_PILOT_10X_INTAKE_BAGS,
    drivers,
    stops,
  };
}
