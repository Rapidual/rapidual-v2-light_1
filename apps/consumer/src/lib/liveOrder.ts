import { ORDER_STAGE_ORDER, type BagCustody, type OrderStage } from "@rapidual/shared";
import { STAGE_FOR_CUSTODY, stageLabel, etaText } from "@rapidual/utils";

export interface LiveOrderDriver {
  name: string;
  vehicle?: string;
  etaMinutes?: number;
}

/** What the Activity live card shows for one in-progress laundry order. */
export interface LiveOrder {
  id: string;
  stage: OrderStage;
  bags: number;
  scheduledFor: string | null;
  address: string | null;
  driver: LiveOrderDriver | null;
  /** When the order reached each stage, where the record shows it. */
  stepTimes: Partial<Record<OrderStage, string>>;
}

export interface BagEventRow {
  to_status: BagCustody;
  created_at: string;
}

/**
 * Stage times from WashHQ's bag scans. The order's stage follows the slowest
 * bag, so a stage's time is when the last bag reached it.
 * "Scheduled" is when the order was placed.
 */
export function stepTimesFromBags(
  createdAt: string,
  bags: { bag_events?: BagEventRow[] | null }[],
): Partial<Record<OrderStage, string>> {
  const times: Partial<Record<OrderStage, string>> = { scheduled: createdAt };
  const perStage = new Map<OrderStage, { latest: string; count: number }>();
  for (const bag of bags) {
    const firstAt = new Map<OrderStage, string>();
    for (const e of bag.bag_events ?? []) {
      const stage = STAGE_FOR_CUSTODY[e.to_status];
      if (!stage || stage === "scheduled") continue;
      const prev = firstAt.get(stage);
      if (!prev || e.created_at < prev) firstAt.set(stage, e.created_at);
    }
    for (const [stage, at] of firstAt) {
      const cur = perStage.get(stage);
      perStage.set(stage, { latest: !cur || at > cur.latest ? at : cur.latest, count: (cur?.count ?? 0) + 1 });
    }
  }
  for (const [stage, v] of perStage) if (v.count === bags.length) times[stage] = v.latest;
  return times;
}

export type StepState = "done" | "current" | "todo";

/** No bag scan means "folding", so it can only be claimed while an order is marked with it. */
export function progressSteps(stage: OrderStage, stepTimes: Partial<Record<OrderStage, string>> = {}) {
  const order = ORDER_STAGE_ORDER.filter((s) => s !== "folding" || stage === "folding");
  const at = order.indexOf(stage);
  return order.map((s, i) => ({
    stage: s,
    label: s === "scheduled" ? "Order placed" : stageLabel(s),
    state: (i < at ? "done" : i === at ? "current" : "todo") as StepState,
    // A time only shows for a step the order has actually reached.
    at: i <= at ? stepTimes[s] ?? null : null,
  }));
}

/** The original's "15 min remaining", only when a driver is on the way and has an ETA. */
export function remainingText(stage: OrderStage, driver: LiveOrderDriver | null): string | null {
  const enRoute = stage === "driver_enroute_pickup" || stage === "driver_enroute_delivery";
  if (!enRoute || !driver || typeof driver.etaMinutes !== "number") return null;
  const eta = etaText(driver.etaMinutes);
  return eta === "Arriving now" ? eta : `${eta} away`;
}

export const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** The time alone today, with the day before that. */
export const whenOf = (iso: string, now = new Date()) => {
  const at = new Date(iso);
  if (at.toDateString() === now.toDateString()) return timeOf(iso);
  return `${at.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}, ${timeOf(iso)}`;
};
