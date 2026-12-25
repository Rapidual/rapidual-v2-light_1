import type { RoutingStop } from "./types.ts";

export interface LoadState {
  bags: number;
  parcels: number;
}

export function startLoad(stops: RoutingStop[]): LoadState {
  let bags = 0;
  for (const stop of stops) {
    if (stop.kind === "laundry_return") bags += stop.units;
  }
  return { bags, parcels: 0 };
}

export function remainingReturnBags(stops: RoutingStop[], visited: ReadonlySet<string>): number {
  let bags = 0;
  for (const stop of stops) {
    if (stop.kind === "laundry_return" && !visited.has(stop.id)) bags += stop.units;
  }
  return bags;
}

export function applyCustomerStop(load: LoadState, stop: RoutingStop): LoadState {
  if (stop.kind === "laundry_pickup") return { bags: load.bags + stop.units, parcels: load.parcels };
  if (stop.kind === "laundry_return") return { bags: load.bags - stop.units, parcels: load.parcels };
  if (stop.kind === "retail_store_pickup") return { bags: load.bags, parcels: load.parcels + stop.units };
  return { bags: load.bags, parcels: load.parcels - stop.units };
}

/** At WashHQ, drop bags that were picked up. Bags still waiting to be returned stay on the van. */
export function unloadAtDepot(load: LoadState, remainingReturns: number): LoadState {
  return { bags: Math.min(load.bags, remainingReturns), parcels: load.parcels };
}
