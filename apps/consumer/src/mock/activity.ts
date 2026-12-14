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

export const ACTIVITY: ActivityItem[] = [
  { id: "ord_8123", kind: "laundry", title: "Wash · Dry · Fold", subtitle: "3 bags · En route to you", date: "Today, 4:30 PM", amount: 19.5, status: "in_progress", icon: "shirt", bags: 3, stage: "washing" },
  { id: "ord_8124", kind: "retail", title: "Target", subtitle: "8 items · Out for delivery", date: "Today, 5:15 PM", amount: 47.2, status: "in_progress", icon: "basket", lines: [{ productId: "tg1", retailerId: "target", qty: 4 }, { productId: "tg2", retailerId: "target", qty: 4 }] },
  { id: "ord_8130", kind: "laundry", title: "Wash · Dry · Fold", subtitle: "2 bags · Scheduled", date: "Fri, 9:00 AM", amount: 13.5, status: "upcoming", icon: "shirt", bags: 2, stage: "scheduled" },
  { id: "ord_8131", kind: "retail", title: "CVS Pharmacy", subtitle: "Prescription refill", date: "Sat, 11:00 AM", amount: 22.0, status: "upcoming", icon: "medkit", lines: [{ productId: "cv1", retailerId: "cvs", qty: 1 }] },
  { id: "ord_8090", kind: "laundry", title: "Wash · Dry · Fold", subtitle: "4 bags · Delivered", date: "Mon, May 25", amount: 24.0, status: "completed", icon: "shirt", bags: 4, stage: "delivered" },
  { id: "ord_8088", kind: "retail", title: "Costco", subtitle: "12 items · Delivered", date: "Sun, May 24", amount: 53.4, status: "completed", icon: "basket", lines: [{ productId: "co1", retailerId: "costco", qty: 4 }, { productId: "co2", retailerId: "costco", qty: 8 }] },
  { id: "ord_8071", kind: "laundry", title: "Wash · Dry · Fold", subtitle: "2 bags · Delivered", date: "Thu, May 21", amount: 13.5, status: "completed", icon: "shirt", bags: 2, stage: "delivered", rated: true },
];
