import type { DriverManifest, ManifestStop, OrderStage } from "@rapidual/shared";
import { orderStageFromWorld, type DispatchWorld, type StopRow } from "@rapidual/utils";
import { ocToday, ocWeekday } from "@/lib/ocDate";
import { DEMO_DRIVER_ID } from "@/mock/route";

export function toManifest(
  world: DispatchWorld,
  driverId: string,
  driverName: string,
  live: boolean,
  today = ocToday(),
): DriverManifest {
  const mine = world.stops
    .filter((s) => s.assignedDriverId === driverId && s.serviceDate === today)
    .sort((a, b) => a.seq - b.seq || a.customerName.localeCompare(b.customerName));

  const stops: ManifestStop[] = mine.map((s) => toStop(world, s));
  const firstOpen = stops.findIndex((s) => s.stopStatus !== "completed" && s.stopStatus !== "exception");
  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i]!;
    if (stop.stopStatus === "completed" || stop.stopStatus === "exception") stop.status = "done";
    else if (i === firstOpen) stop.status = "active";
    else stop.status = "upcoming";
  }

  return {
    routeId: live ? "today" : "oc-santaana-central",
    routeName: live ? "Today's route" : "Santa Ana Central",
    serviceDay: ocWeekday(today),
    driver: { name: driverName, vehicle: live ? "Route car" : "Van 7C" },
    utilization: 0,
    stops,
  };
}

function toStop(world: DispatchWorld, stop: StopRow): ManifestStop {
  const bags = stop.orderId ? world.bags.filter((b) => b.orderId === stop.orderId) : [];
  const stage: OrderStage | undefined = stop.orderId ? orderStageFromWorld(world, stop.orderId) : undefined;
  return {
    id: stop.id,
    seq: stop.seq,
    kind: stop.kind,
    customerName: stop.customerName,
    address: stop.address,
    lat: stop.lat,
    lng: stop.lng,
    coordSource: stop.coordSource,
    status: "upcoming",
    stopStatus: stop.status,
    exception: stop.exception,
    bagCount: stop.expectedBagCount ?? (bags.length || undefined),
    parcelCount: stop.parcelCount,
    partner: stop.partner,
    orderId: stop.orderId ?? stop.retailOrderId ?? undefined,
    stage,
    preferences: stop.preferences,
    windowStart: stop.windowStart,
    windowEnd: stop.windowEnd,
    notes: stop.notes,
    scannedTags: stop.scannedTags,
  };
}

export function manifestDriverId(live: boolean, userId: string): string {
  return live ? userId : DEMO_DRIVER_ID;
}
