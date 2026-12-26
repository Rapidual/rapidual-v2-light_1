import type { ActivityItem } from "@/data/activityTypes";
import { isApproved } from "@/data/bigStores";
import { retailerSite } from "@/lib/retailerSites";

/** Bags to preset when reordering a laundry order (never below 1). */
export function reorderBags(item: Pick<ActivityItem, "bags">): number {
  const n = Math.floor(item.bags ?? 0);
  return n >= 1 ? n : 1;
}

/** Stores on a past order that have their own site to open. */
export function reorderStores(item: Pick<ActivityItem, "lines">): string[] {
  return [...new Set((item.lines ?? []).map((line) => line.retailerId))].filter((id) => isApproved(id) && retailerSite(id) !== null);
}

export const canReorder = (item: ActivityItem): boolean =>
  item.kind === "laundry" ? true : reorderStores(item).length > 0;
