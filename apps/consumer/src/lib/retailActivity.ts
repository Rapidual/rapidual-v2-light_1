import type { ActivityItem, ActivityStatus } from "@/data/activityTypes";

export interface RetailActivitySource {
  id: string;
  status: string;
  subtotalCents: number;
  createdAt: string;
  /** The store, when every item came from one. */
  storeName: string | null;
  lines: NonNullable<ActivityItem["lines"]>;
}

function itemLabel(count: number): string {
  return `${count} item${count === 1 ? "" : "s"}`;
}

/** A timestamp with no zone is UTC. PostgREST usually sends an offset already. */
export function parseServerTimestamp(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return Number.NaN;
  const hasZone = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(trimmed);
  if (hasZone) return Date.parse(trimmed);
  const normalized = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T");
  return Date.parse(`${normalized}Z`);
}

/**
 * pending_payment stays visible until the server sets status to canceled.
 * The sweep does that after Stripe confirms the PaymentIntent is canceled.
 */
export function retailActivityItem(row: RetailActivitySource): ActivityItem {
  const count = itemLabel(row.lines.reduce((sum, line) => sum + line.qty, 0));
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
    title: row.storeName ?? "Marketplace order",
    subtitle: `${count} · ${detail}`,
    date: new Date(parseServerTimestamp(row.createdAt)).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }),
    amount: row.status === "canceled" ? 0 : row.subtotalCents / 100,
    status,
    icon: "basket",
    lines: row.lines,
  };
}
