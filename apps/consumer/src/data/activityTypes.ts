export type ActivityStatus = "in_progress" | "upcoming" | "completed" | "canceled";

export interface ActivityItem {
  id: string;
  title: string;
  subtitle: string;
  date: string;
  /** Dollars charged, or an estimate when `estimated`. Null when only the count can say. */
  amount: number | null;
  /** True until WashHQ counts the bags. */
  estimated?: boolean;
  status: ActivityStatus;
  icon: string;
  /** Bags on the order (counted when known). Lets Reorder preset the count. */
  bags?: number;
  /** The order's stage from the orders table. */
  stage?: string;
  /** A rating exists for this order. */
  rated?: boolean;
}
