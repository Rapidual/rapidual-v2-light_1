import type { DriverAction, QueuedAction } from "@rapidual/driver-offline";
import type { DriverStop, DriverWorld } from "./types";

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

function applyOne(world: DriverWorld, action: DriverAction): DriverWorld {
  if (action.type === "gps_breadcrumb" || action.type === "washhq_intake" || action.type === "washhq_handoff") {
    if (action.type === "washhq_intake") {
      return {
        ...world,
        bags: world.bags.map((bag) => (same(bag.tagId, action.tag) && (bag.custody === "picked_up" || bag.custody === "tagged") ? { ...bag, custody: "at_washhq" } : bag)),
      };
    }
    if (action.type === "washhq_handoff") {
      return {
        ...world,
        bags: world.bags.map((bag) => (same(bag.tagId, action.tag) && bag.custody === "washing" ? { ...bag, custody: "ready" } : bag)),
      };
    }
    return world;
  }
  const stop = world.stops.find((row) => row.id === action.stopId);
  if (!stop) return world;
  const patch = (change: Partial<DriverStop>): DriverWorld => ({
    ...world,
    stops: world.stops.map((row) => (row.id === stop.id ? { ...row, ...change } : row)),
  });
  switch (action.type) {
    case "arrived":
    case "stop_status":
      if (stop.status === "completed" || stop.status === "exception") return world;
      return patch({ status: action.type === "stop_status" ? action.to : "enroute" });
    case "stop_problem":
      return patch({ status: "exception", exception: action.exception });
    case "bag_scan":
      return patch({
        status: stop.status === "pending" ? "enroute" : stop.status,
        scannedTags: stop.scannedTags.some((tag) => same(tag, action.tag)) ? stop.scannedTags : [...stop.scannedTags, action.tag],
      });
    case "proof_photo":
      return patch({ proofPhotoPath: action.path });
    default:
      return world;
  }
}

export function withPending(world: DriverWorld, items: readonly QueuedAction[]): DriverWorld {
  return items.reduce((next, item) => applyOne(next, item.action), world);
}

export function kindLabel(kind: DriverStop["kind"]): string {
  switch (kind) {
    case "laundry_pickup":
    case "pickup":
      return "Laundry pickup";
    case "laundry_return":
    case "redeliver":
      return "Laundry return";
    case "retail_store_pickup":
      return "Store pickup";
    default:
      return "Drop-off";
  }
}
