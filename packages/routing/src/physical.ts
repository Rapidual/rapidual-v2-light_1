import {
  DEFAULT_BAG_VOLUME_LITERS,
  DEFAULT_BAG_WEIGHT_KG,
  DEFAULT_PARCEL_VOLUME_LITERS,
  DEFAULT_PARCEL_WEIGHT_KG,
  DEFAULT_TRUNK_VOLUME_LITERS,
  DEFAULT_TRUNK_WEIGHT_KG,
  FRAGILE_MAX_IN_CAR_MIN,
  PERISHABLE_MAX_IN_CAR_MIN,
} from "./constants.ts";
import { storeOrderKey } from "./constraints.ts";
import type { RoutingStop, Vehicle } from "./types.ts";

export interface PhysicalLoad {
  bags: number;
  parcels: number;
  volumeLiters: number;
  weightKg: number;
}

export function physicalLimitsOn(vehicle: Vehicle): boolean {
  return vehicle.volumeLiters != null || vehicle.weightKg != null;
}

export function withPhysicalVehicle(vehicle: Vehicle, enabled: boolean): Vehicle {
  if (!enabled) return vehicle;
  return {
    ...vehicle,
    volumeLiters: vehicle.volumeLiters ?? DEFAULT_TRUNK_VOLUME_LITERS,
    weightKg: vehicle.weightKg ?? DEFAULT_TRUNK_WEIGHT_KG,
  };
}

function laundryUnits(stop: RoutingStop): boolean {
  return stop.kind === "laundry_pickup" || stop.kind === "laundry_return";
}

export function stopVolumeLiters(stop: RoutingStop): number {
  if (stop.volumeLiters != null && Number.isFinite(stop.volumeLiters)) return Math.max(0, stop.volumeLiters);
  const per = laundryUnits(stop) ? DEFAULT_BAG_VOLUME_LITERS : DEFAULT_PARCEL_VOLUME_LITERS;
  return stop.units * per;
}

export function stopWeightKg(stop: RoutingStop): number {
  if (stop.weightKg != null && Number.isFinite(stop.weightKg)) return Math.max(0, stop.weightKg);
  const per = laundryUnits(stop) ? DEFAULT_BAG_WEIGHT_KG : DEFAULT_PARCEL_WEIGHT_KG;
  return stop.units * per;
}

export function startPhysicalLoad(stops: RoutingStop[]): PhysicalLoad {
  let bags = 0;
  let volumeLiters = 0;
  let weightKg = 0;
  for (const stop of stops) {
    if (stop.kind !== "laundry_return") continue;
    bags += stop.units;
    volumeLiters += stopVolumeLiters(stop);
    weightKg += stopWeightKg(stop);
  }
  return { bags, parcels: 0, volumeLiters, weightKg };
}

export function applyPhysicalStop(load: PhysicalLoad, stop: RoutingStop): PhysicalLoad {
  const volume = stopVolumeLiters(stop);
  const weight = stopWeightKg(stop);
  if (stop.kind === "laundry_pickup") {
    return {
      bags: load.bags + stop.units,
      parcels: load.parcels,
      volumeLiters: load.volumeLiters + volume,
      weightKg: load.weightKg + weight,
    };
  }
  if (stop.kind === "laundry_return") {
    return {
      bags: load.bags - stop.units,
      parcels: load.parcels,
      volumeLiters: load.volumeLiters - volume,
      weightKg: load.weightKg - weight,
    };
  }
  if (stop.kind === "retail_store_pickup") {
    return {
      bags: load.bags,
      parcels: load.parcels + stop.units,
      volumeLiters: load.volumeLiters + volume,
      weightKg: load.weightKg + weight,
    };
  }
  return {
    bags: load.bags,
    parcels: load.parcels - stop.units,
    volumeLiters: load.volumeLiters - volume,
    weightKg: load.weightKg - weight,
  };
}

/** After a WashHQ unload, remaining returns keep their volume and weight. Picked-up bags leave. */
export function unloadPhysicalAtDepot(load: PhysicalLoad, remainingReturns: RoutingStop[]): PhysicalLoad {
  let bags = 0;
  let volumeLiters = 0;
  let weightKg = 0;
  for (const stop of remainingReturns) {
    bags += stop.units;
    volumeLiters += stopVolumeLiters(stop);
    weightKg += stopWeightKg(stop);
  }
  return {
    bags: Math.min(load.bags, bags),
    parcels: load.parcels,
    volumeLiters: Math.min(load.volumeLiters, volumeLiters),
    weightKg: Math.min(load.weightKg, weightKg),
  };
}

export function inCarCeilingMin(stop: RoutingStop): number | null {
  if (stop.maxInCarMin != null && Number.isFinite(stop.maxInCarMin)) return Math.max(0, stop.maxInCarMin);
  if (stop.perishable) return PERISHABLE_MAX_IN_CAR_MIN;
  if (stop.fragile) return FRAGILE_MAX_IN_CAR_MIN;
  return null;
}

export function applyInCarCeilings(stops: RoutingStop[], enabled: boolean): RoutingStop[] {
  if (!enabled) return stops;
  const ceilingByKey = new Map<string, number>();
  for (const stop of stops) {
    const ceiling = inCarCeilingMin(stop);
    if (ceiling == null) continue;
    const key = storeOrderKey(stop) ?? stop.orderId ?? stop.id;
    const current = ceilingByKey.get(key);
    ceilingByKey.set(key, current == null ? ceiling : Math.min(current, ceiling));
  }
  return stops.map((stop) => {
    const key = storeOrderKey(stop) ?? stop.orderId ?? stop.id;
    const ceiling = ceilingByKey.get(key);
    if (ceiling == null) return stop;
    return { ...stop, maxInCarMin: stop.maxInCarMin ?? ceiling };
  });
}

export function remainingReturnStops(stops: RoutingStop[], visited: ReadonlySet<string>): RoutingStop[] {
  return stops.filter((stop) => stop.kind === "laundry_return" && !visited.has(stop.id));
}
