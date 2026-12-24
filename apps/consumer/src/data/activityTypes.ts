export type ActivityStatus = "in_progress" | "upcoming" | "completed" | "canceled";
export type ActivityKind = "laundry" | "retail";

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  title: string;
  subtitle: string;
  date: string;
  /** Dollars charged, or an estimate when `estimated`. Null when only the count can say. */
  amount: number | null;
  /** True until WashHQ counts the bags. */
  estimated?: boolean;
  status: ActivityStatus;
  icon: string;
  /** Laundry: bags on the order (counted when known). Lets Reorder preset the count. */
  bags?: number;
  /** Laundry: the order's stage from the orders table. */
  stage?: string;
  /** Retail: what was bought, so Reorder can refill the cart. */
  lines?: { productId: string; retailerId: string; qty: number }[];
  /** Laundry: a rating exists for this order. */
  rated?: boolean;
}
