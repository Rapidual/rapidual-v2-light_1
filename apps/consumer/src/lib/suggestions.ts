import { bagTierPrice, currency, predictPickup } from "@rapidual/utils";
import type { ActivityItem } from "@/data/activityTypes";
import { RETAIL_PARTNERS } from "@/data/retailers";
import type { LaundryOffer } from "@/lib/promo";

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
  cta: string;
  action: SuggestionAction;
}

export interface SuggestionInput {
  /** Weekday and bag count of past laundry pickups. */
  history: { weekday: number; bags: number }[];
  /** The Activity feed: laundry and retail orders. */
  items: ActivityItem[];
  recurringActive: boolean;
  /** From quote-laundry. */
  offers: LaundryOffer[];
  /** The big stores we may name, by id. */
  stores?: readonly string[];
}

/**
 * The original's "Personalized for You", built from the customer's own orders.
 * Every number comes from their history or the real price ladder.
 */
export function buildSuggestions({ history, items, recurringActive, offers, stores = [] }: SuggestionInput): Suggestion[] {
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
      cta: `Set ${pred.typicalBags} bags`,
      action: { kind: "bags", bags: pred.typicalBags },
    });
  }

  if (pred?.weekday != null) {
    out.push({
      id: "day",
      icon: "calendar",
      title: `Book ${DAYS[pred.weekday]}`,
      reason: "Your usual pickup day",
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
    .filter((x) => x.partner?.available && stores.includes(x.partner.id))
    .sort((a, b) => b.n - a.n)[0];
  // One order isn't a favorite.
  if (top?.partner && top.n >= 2) {
    out.push({
      id: "store",
      icon: "storefront",
      title: `Shop ${top.partner.name}`,
      reason: "Your most used store",
      cta: `Open ${top.partner.name}`,
      action: { kind: "store", retailerId: top.partner.id },
    });
  }

  if (!recurringActive && pred?.weekday != null) {
    out.push({
      id: "recurring",
      icon: "repeat",
      title: "Save your usual day",
      reason: `You order most on ${DAYS[pred.weekday]}s`,
      detail: "We remember it. You still book each pickup.",
      cta: "Save it",
      action: { kind: "recurring" },
    });
  }

  // The server picks the offers, so an expired or used code never shows here.
  for (const offer of offers) {
    out.push({
      id: `offer-${offer.code}`,
      icon: "pricetag",
      title: offer.title,
      reason: offer.code.startsWith("CR") ? offer.reason : `${offer.reason} with ${offer.code}`,
      cta: offer.code.startsWith("CR") ? "Use it" : `Apply ${offer.code}`,
      action: { kind: "promo", code: offer.code },
    });
  }

  return out;
}

