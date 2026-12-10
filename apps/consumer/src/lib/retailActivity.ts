import type { ActivityItem, ActivityStatus } from "@/mock/activity";

/** Same window the abandoned-cart sweep uses: created_at age, not the last tap. */
export const ABANDONED_CART_MS = 30 * 60 * 1000;

export interface RetailActivitySource {
  id: string;
  status: string;
  subtotalCents: number;
  createdAt: string;
  itemCount: number;
}

function itemLabel(count: number): string {
  return `${count} item${count === 1 ? "" : "s"}`;
}

/**
 * Unpaid retail rows the sweep would cancel, or already left pending_payment
 * with a canceled PaymentIntent, are not an upcoming marketplace order.
 * A canceled row is past, with its own copy. A pending_payment row younger
 * than the sweep window can still be the checkout in progress.
 */
export function retailActivityItem(row: RetailActivitySource, now: number): ActivityItem | null {
  const created = Date.parse(row.createdAt);
  const abandoned = row.status === "pending_payment"
    && Number.isFinite(created)
    && now - created >= ABANDONED_CART_MS;
  if (abandoned) return null;

  const count = itemLabel(row.itemCount);
  let status: ActivityStatus;
  let detail: string;
  if (row.status === "canceled") {
    status = "canceled";
    detail = "Canceled";
  } else if (row.status === "delivered") {
    status = "completed";
    detail = "Delivered";
  } else if (row.status === "out_for_delivery") {
    status = "in_progress";
    detail = "Out for delivery";
  } else if (row.status === "paid") {
    status = "upcoming";
    detail = "Paid";
  } else if (row.status === "pending_payment") {
    status = "upcoming";
    detail = "Pending payment";
  } else {
    status = "upcoming";
    detail = "Scheduled";
  }

  return {
    id: row.id,
    kind: "retail",
    title: "Marketplace order",
    subtitle: `${count} · ${detail}`,
    date: new Date(row.createdAt).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }),
    amount: row.subtotalCents / 100,
    status,
    icon: "basket",
  };
}
