import type { ActivityItem } from "@/mock/activity";
import { productById } from "@/mock/catalog";
import { RETAIL_PARTNERS } from "@/mock/retail-partners";

/** Bags to preset when reordering a laundry order (never below 1). */
export function reorderBags(item: Pick<ActivityItem, "bags">): number {
  const n = Math.floor(item.bags ?? 0);
  return n >= 1 ? n : 1;
}

export interface RetailReorder {
  /** productId → qty to put back in the cart. */
  add: Record<string, number>;
  /** Items left out: no longer sold, or the store isn't open in the marketplace. */
  skipped: number;
}

/**
 * Splits a past retail order into what can go back in the cart today.
 * Only products still in the catalog from stores that are open count.
 */
export function retailReorder(item: Pick<ActivityItem, "lines">): RetailReorder {
  const add: Record<string, number> = {};
  let skipped = 0;
  for (const l of item.lines ?? []) {
    const product = productById(l.productId);
    const open = RETAIL_PARTNERS.find((p) => p.id === (product?.retailerId ?? l.retailerId))?.available === true;
    if (!product || !open || l.qty < 1) {
      skipped += Math.max(0, l.qty);
      continue;
    }
    add[l.productId] = (add[l.productId] ?? 0) + l.qty;
  }
  return { add, skipped };
}

export const canReorder = (item: ActivityItem): boolean =>
  item.kind === "laundry" ? true : Object.keys(retailReorder(item).add).length > 0;
