import type { BagRow } from "@rapidual/utils";
import type { ManifestStop } from "@rapidual/shared";

export type StopStep = "start" | "scan" | "confirm" | "done";

export const unscanned = (stop: ManifestStop, bags: readonly BagRow[]) => {
  const seen = new Set((stop.scannedTags ?? []).map((t) => t.toUpperCase()));
  return bags.filter((bag) => !seen.has(bag.tagId.toUpperCase()));
};

/** The one thing to do at a stop: drive there, scan every bag, then confirm. */
export function stopStep(stop: ManifestStop, bags: readonly BagRow[]): StopStep {
  if (stop.stopStatus === "completed" || stop.stopStatus === "exception") return "done";
  if (stop.stopStatus !== "enroute") return "start";
  return unscanned(stop, bags).length > 0 ? "scan" : "confirm";
}

export function confirmLabel(stop: ManifestStop): string {
  switch (stop.kind) {
    case "retail_store_pickup": return "Swipe to confirm store pickup";
    case "laundry_pickup": return "Swipe to confirm pickup";
    case "laundry_return":
    case "redeliver": return "Swipe to confirm delivery";
    default: return "Swipe to confirm drop-off";
  }
}
