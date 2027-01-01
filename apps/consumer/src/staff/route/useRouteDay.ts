import { useEffect, useMemo, useState } from "react";
import type { ManifestStop } from "@rapidual/shared";
import type { BagRow, DispatchWorld } from "@rapidual/utils";
import { isAccepted } from "@/staff/lib/accepted";
import { ocClockMinutes, ocToday } from "@/staff/lib/ocDate";
import { useOps } from "@/staff/store/manifest";
import { useRoutePlan } from "@/staff/store/routePlan";
import { arrange, timesHold, type DrivePlan, type RouteRow } from "@/staff/route/plan";

/** Laundry bags in the car, on their way to WashHQ. */
export function bagsInCar(world: DispatchWorld, stops: readonly ManifestStop[]): BagRow[] {
  const done = new Set(stops.filter((s) => s.kind === "laundry_pickup" && s.stopStatus === "completed").map((s) => s.orderId));
  return world.bags.filter((b) => b.custody === "picked_up" && done.has(b.orderId));
}
export const bagsAboard = (world: DispatchWorld, stops: readonly ManifestStop[]): number => bagsInCar(world, stops).length;

export interface RouteDay {
  /** What's left, in order. */
  rows: RouteRow[];
  done: ManifestStop[];
  total: number;
  aboard: number;
  plan: DrivePlan | null;
  /** The arrival times can still be true. When they can't, none show. */
  times: boolean;
  busy: boolean;
  changes: number;
}

/** `fallback` is the order to use for anything the engine hasn't planned. */
export function useRouteDay(fallback?: readonly ManifestStop[]): RouteDay {
  const all = useOps((s) => s.manifest.stops);
  const world = useOps((s) => s.world);
  const { plan, busy, changes } = useRoutePlan();
  const [now, setNow] = useState(() => ocClockMinutes());
  useEffect(() => {
    const timer = setInterval(() => setNow(ocClockMinutes()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return useMemo(() => {
    const stops = (fallback ?? all).filter(isAccepted);
    const aboard = bagsAboard(world, stops);
    const rows = arrange(stops, plan, aboard);
    return { rows, done: stops.filter((s) => s.status === "done"), total: stops.length, aboard, plan, times: timesHold(plan, rows, ocToday(), now), busy, changes };
  }, [all, busy, changes, fallback, now, plan, world]);
}
