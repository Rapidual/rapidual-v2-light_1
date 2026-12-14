import { bagTierPrice, currency, predictPickup } from "@rapidual/utils";
import type { ActivityItem } from "@/mock/activity";
import { RETAIL_PARTNERS } from "@/mock/retail-partners";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type SuggestionAction =
  | { kind: "bags"; bags: number }
  | { kind: "schedule"; bags: number }
  | { kind: "store"; retailerId: string }
  | { kind: "recurring" }
  | { kind: "promo"; code: string };

export interface Suggestion {
  id: string;
  icon: "bag-handle" | "calendar" | "storefront" | "repeat" | "pricetag";
  title: string;
  reason: string;
  /** Extra line, such as what it saves. */
  detail?: string;
  /** 0..100 match, only where it comes from their own history. */
  match?: number;
  cta: string;
  action: SuggestionAction;
}

export interface SuggestionStats {
  orders: number;
  avgBags: number | null;
  retailers: number;
}

export interface SuggestionInput {
  /** Weekday and bag count of past laundry pickups. */
  history: { weekday: number; bags: number }[];
  /** The Activity feed: laundry and retail orders. */
  items: ActivityItem[];
  recurringActive: boolean;
}

/**
 * The original's "Personalized for You", built from the customer's own orders.
 * Every number comes from their history or the real price ladder and promo list.
 */
export function buildSuggestions({ history, items, recurringActive }: SuggestionInput): Suggestion[] {
  const out: Suggestion[] = [];
  const pred = predictPickup(history);

  if (pred && pred.typicalBags > 1) {
    const save = bagTierPrice(1) - bagTierPrice(pred.typicalBags);
    out.push({
      id: "bags",
      icon: "bag-handle",
      title: `Try ${pred.typicalBags} bags`,
      reason: "Based on your past pickups",
      detail: save > 0 ? `Save ${currency(save)} per bag` : undefined,
      match: Math.round(pred.confidence * 100),
      cta: `Set ${pred.typicalBags} bags`,
      action: { kind: "bags", bags: pred.typicalBags },
    });
  }

  if (pred) {
    out.push({
      id: "day",
      icon: "calendar",
      title: `Book ${DAYS[pred.weekday]}`,
      reason: "Your usual pickup day",
      match: Math.round(pred.confidence * 100),
      cta: `Schedule for ${DAYS[pred.weekday]}`,
      action: { kind: "schedule", bags: pred.typicalBags },
    });
  }

  // Most-used store, counted by retail orders that bought from it.
  const storeOrders = new Map<string, number>();
  let retailOrders = 0;
  for (const it of items) {
    if (it.kind !== "retail" || !it.lines?.length) continue;
    retailOrders += 1;
    for (const id of new Set(it.lines.map((l) => l.retailerId))) storeOrders.set(id, (storeOrders.get(id) ?? 0) + 1);
  }
  const top = [...storeOrders.entries()]
    .map(([id, n]) => ({ partner: RETAIL_PARTNERS.find((p) => p.id === id), n }))
    .filter((x) => x.partner?.available)
    .sort((a, b) => b.n - a.n)[0];
  if (top?.partner) {
    out.push({
      id: "store",
      icon: "storefront",
      title: `Shop ${top.partner.name}`,
      reason: "Your most used store",
      match: Math.round((top.n / retailOrders) * 100),
      cta: `Open ${top.partner.name}`,
      action: { kind: "store", retailerId: top.partner.id },
    });
  }

  if (!recurringActive && pred && history.length >= 2) {
    out.push({
      id: "recurring",
      icon: "repeat",
      title: "Set up weekly pickup",
      reason: `You order most on ${DAYS[pred.weekday]}s`,
      detail: "Same day each week, add bags anytime",
      match: Math.round(pred.confidence * 100),
      cta: "Set up weekly pickup",
      action: { kind: "recurring" },
    });
  }

  // Welcome offer only before the first laundry order, with a code the server honors.
  if (!items.some((it) => it.kind === "laundry")) {
    out.push({
      id: "welcome",
      icon: "pricetag",
      title: "Welcome offer",
      reason: "15% off your first bags with WELCOME15",
      cta: "Apply WELCOME15",
      action: { kind: "promo", code: "WELCOME15" },
    });
  }

  return out;
}

export function suggestionStats(items: ActivityItem[]): SuggestionStats {
  const laundry = items.filter((it) => it.kind === "laundry" && typeof it.bags === "number");
  const retailers = new Set(items.flatMap((it) => (it.kind === "retail" ? (it.lines ?? []).map((l) => l.retailerId) : [])));
  return {
    orders: items.length,
    avgBags: laundry.length ? Math.round((laundry.reduce((s, it) => s + (it.bags ?? 0), 0) / laundry.length) * 10) / 10 : null,
    retailers: retailers.size,
  };
}
