import {
  DEFAULT_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SHIFT_START_MIN,
  optimizeRoute,
  rankInsertion,
  SCHEDULED_SHIFT_END_MIN,
  type LiveRoute,
  type RoutingStop,
  type TravelMatrix,
} from "../../../packages/routing/src/index.ts";

/** One branch that could fill the order. The database only sends ones that are live and open. */
export interface Branch { chainId: string; storeId: string; lat: number; lng: number }
export interface Point { lat: number; lng: number }
export interface Picked { branches: Record<string, string>; addedMeters: number; driverId: string | null }

const vehicle = { bags: DEFAULT_BAGS, parcels: DEFAULT_PARCELS, shiftStartMin: DEFAULT_SHIFT_START_MIN, shiftEndMin: SCHEDULED_SHIFT_END_MIN };
/** Nobody is driving yet. Then the best branch is the one on the way from WashHQ. */
const NOBODY = "nobody";

export function routesFor(stops: { driverId: string | null; stop: RoutingStop }[], depot: Point, serviceDate: string): LiveRoute[] {
  const by = new Map<string, RoutingStop[]>();
  for (const { driverId, stop } of stops) by.set(driverId ?? NOBODY, [...(by.get(driverId ?? NOBODY) ?? []), stop]);
  if (by.size === 0) by.set(NOBODY, []);
  return [...by].map(([driverId, list]) => ({ driverId, stops: list, vehicle, depot, serviceDate, plan: optimizeRoute({ depot, stops: list, vehicle, serviceDate }) }));
}

/** Every point one route's matrix needs, so all the choices are compared on the same roads. */
export const pointsFor = (route: LiveRoute, branches: readonly Branch[], door: Point) => [
  { id: "__depot__", ...route.depot },
  ...route.stops.map((s) => ({ id: s.id, lat: s.lat, lng: s.lng })),
  ...branches.map((b) => ({ id: b.storeId, lat: b.lat, lng: b.lng })),
  { id: "door", ...door },
];

/** One branch for each retailer: every way to choose them. */
function combinations(branches: readonly Branch[]): Branch[][] {
  const by = new Map<string, Branch[]>();
  for (const b of branches) by.set(b.chainId, [...(by.get(b.chainId) ?? []), b]);
  return [...by.values()].reduce<Branch[][]>((all, options) => all.flatMap((a) => options.map((b) => [...a, b])), [[]]);
}

/**
 * The branches that add the least driving to a day that's already planned, laundry and all. It asks
 * Routing the same question dispatch does: put these stops into that route, and what does it add?
 * Null when a retailer has nowhere open.
 */
export function pickBranches(chains: readonly string[], branches: readonly Branch[], door: Point, routes: LiveRoute[], matrices: Record<string, TravelMatrix> = {}): Picked | null {
  if (chains.length === 0 || chains.some((c) => !branches.some((b) => b.chainId === c))) return null;
  let best: (Picked & { minutes: number; key: string }) | null = null;
  for (const choice of combinations(branches.filter((b) => chains.includes(b.chainId)))) {
    const stops: RoutingStop[] = [
      ...choice.map((b) => ({ id: b.storeId, kind: "retail_store_pickup" as const, lat: b.lat, lng: b.lng, units: 1, shopOrderId: "new", storeId: b.storeId })),
      { id: "door", kind: "retail_dropoff", lat: door.lat, lng: door.lng, units: choice.length, shopOrderId: "new" },
    ];
    // Too long a detour for one driver is still the best branch if it's the shortest there is. Ops decides who drives.
    const { offers } = rankInsertion({ enabled: true, candidate: { kind: "store_order", stops }, routes, maxAddedMinutes: 24 * 60, matrices });
    const key = choice.map((b) => b.storeId).join();
    for (const o of offers) {
      // The same miles both ways: fewer minutes, then the same answer every time.
      if (!best || o.addedMeters < best.addedMeters || (o.addedMeters === best.addedMeters && (o.addedMinutes < best.minutes || (o.addedMinutes === best.minutes && key < best.key)))) {
        best = { branches: Object.fromEntries(choice.map((b) => [b.chainId, b.storeId])), addedMeters: o.addedMeters, driverId: o.driverId === NOBODY ? null : o.driverId, minutes: o.addedMinutes, key };
      }
    }
  }
  return best && { branches: best.branches, addedMeters: best.addedMeters, driverId: best.driverId };
}
