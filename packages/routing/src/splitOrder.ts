import { CO_ROUTE_EVENING_CUTOFF_MIN } from "./constants.ts";
import { storeOrderKey } from "./constraints.ts";
import { fallbackLeg } from "./geo.ts";
import type { CoRouteHeld } from "./coRoute.ts";
import type { RoutingStop } from "./types.ts";

export interface SplitDecision {
  cartId: string;
  split: boolean;
  reason: string;
  readyStoreIds: string[];
  heldStoreIds: string[];
}

function cartKey(stop: RoutingStop): string | undefined {
  if (stop.cartId) return stop.cartId;
  return stop.shopOrderId ?? stop.retailOrderId;
}

function dropSlaEnd(drop: RoutingStop | undefined, cutoff: number): number {
  if (drop?.windowEndMin != null) return Math.min(drop.windowEndMin, cutoff);
  return cutoff;
}

function travelMin(from: RoutingStop, to: RoutingStop): number {
  return fallbackLeg(from, to).seconds / 60;
}

/**
 * Split a multi-retailer cart when waiting for the slowest store would miss
 * the same-day drop SLA. Ready stores keep a same-day drop. A store that
 * cannot make the SLA is held with its split drop.
 */
export function splitMultiStoreCarts(
  stops: RoutingStop[],
  input?: { eveningCutoffMin?: number },
): { stops: RoutingStop[]; held: CoRouteHeld[]; splits: SplitDecision[] } {
  const cutoff = input?.eveningCutoffMin ?? CO_ROUTE_EVENING_CUTOFF_MIN;
  const carts = new Map<string, RoutingStop[]>();
  for (const stop of stops) {
    if (stop.kind !== "retail_store_pickup" && stop.kind !== "retail_dropoff") continue;
    const key = cartKey(stop);
    if (!key) continue;
    const list = carts.get(key) ?? [];
    list.push(stop);
    carts.set(key, list);
  }

  const splits: SplitDecision[] = [];
  const dropIds = new Set<string>();
  const held: CoRouteHeld[] = [];
  const extras: RoutingStop[] = [];
  const rewritten = new Map<string, RoutingStop>();

  for (const [cartId, group] of [...carts.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const pickups = group.filter((stop) => stop.kind === "retail_store_pickup");
    const drops = group.filter((stop) => stop.kind === "retail_dropoff");
    const storeIds = [...new Set(pickups.map((stop) => stop.storeId ?? stop.retailerId ?? stop.id))];
    if (storeIds.length < 2 || drops.length === 0) continue;
    const drop = drops[0]!;
    const slaEnd = dropSlaEnd(drop, cutoff);
    const readyByStore = pickups.map((pickup) => {
      const ready = pickup.windowStartMin ?? pickup.packReadyMin ?? 0;
      const arriveDrop = ready + (pickup.serviceMinutes ?? 4) + travelMin(pickup, drop);
      return {
        pickup,
        storeId: pickup.storeId ?? pickup.retailerId ?? pickup.id,
        ready,
        canMeet: arriveDrop <= slaEnd + 1e-6,
      };
    });
    const slowest = Math.max(...readyByStore.map((row) => row.ready));
    const lastPickup = readyByStore.find((row) => row.ready === slowest)?.pickup ?? pickups[0]!;
    const consolidatedArrive = slowest + (lastPickup.serviceMinutes ?? 4) + travelMin(lastPickup, drop);
    if (consolidatedArrive <= slaEnd + 1e-6 && readyByStore.every((row) => row.canMeet)) {
      splits.push({
        cartId,
        split: false,
        reason: "consolidated cart meets same-day SLA",
        readyStoreIds: storeIds,
        heldStoreIds: [],
      });
      continue;
    }

    const readyStoreIds: string[] = [];
    const heldStoreIds: string[] = [];
    for (const dropStop of drops) dropIds.add(dropStop.id);
    for (const row of readyByStore) {
      const splitOrderId = `${cartId}:${row.storeId}`;
      if (row.canMeet) {
        readyStoreIds.push(row.storeId);
        rewritten.set(row.pickup.id, {
          ...row.pickup,
          shopOrderId: row.pickup.shopOrderId ? splitOrderId : row.pickup.shopOrderId,
          retailOrderId: row.pickup.retailOrderId ? splitOrderId : row.pickup.retailOrderId,
          cartId,
        });
        extras.push({
          ...drop,
          id: `${drop.id}:${row.storeId}`,
          units: row.pickup.units,
          shopOrderId: drop.shopOrderId ? splitOrderId : drop.shopOrderId,
          retailOrderId: drop.retailOrderId ? splitOrderId : drop.retailOrderId,
          cartId,
          volumeLiters: row.pickup.volumeLiters,
          weightKg: row.pickup.weightKg,
          fragile: row.pickup.fragile,
          perishable: row.pickup.perishable,
          maxInCarMin: row.pickup.maxInCarMin ?? drop.maxInCarMin,
        });
      } else {
        heldStoreIds.push(row.storeId);
        held.push({ stopId: row.pickup.id, reason: "split: store prep misses same-day SLA" });
      }
    }
    splits.push({
      cartId,
      split: true,
      reason: "slow store would miss same-day SLA",
      readyStoreIds,
      heldStoreIds,
    });
  }

  if (splits.every((row) => !row.split)) {
    return { stops, held: [], splits };
  }

  const next: RoutingStop[] = [];
  for (const stop of stops) {
    if (dropIds.has(stop.id)) continue;
    const heldPickup = held.some((row) => row.stopId === stop.id);
    if (heldPickup) continue;
    next.push(rewritten.get(stop.id) ?? stop);
  }
  next.push(...extras);
  return { stops: next, held, splits };
}

export function cartIdOf(stop: RoutingStop): string | undefined {
  return cartKey(stop) ?? storeOrderKey(stop);
}
