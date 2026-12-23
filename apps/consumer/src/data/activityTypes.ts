export type ActivityStatus = "in_progress" | "upcoming" | "completed";
export type ActivityKind = "laundry" | "retail";

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  title: string;
  subtitle: string;
  date: string;
  amount: number;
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
