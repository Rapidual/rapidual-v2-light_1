import type { ActivityItem } from "@/data/activityTypes";

/** Bags to preset when reordering a laundry order (never below 1). */
export function reorderBags(item: Pick<ActivityItem, "bags">): number {
  const n = Math.floor(item.bags ?? 0);
  return n >= 1 ? n : 1;
}
