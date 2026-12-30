import type { Channel, Milestone, Urgency } from "./types.ts";
import { MILESTONES } from "./types.ts";

export interface MilestoneSpec {
  id: Milestone;
  urgency: Urgency;
  channels: readonly Channel[];
  /** Seconds a push stays relevant. Null means no expiry. */
  ttlSeconds: number | null;
}

export const MILESTONE_REGISTRY: Record<Milestone, MilestoneSpec> = {
  pickup_en_route: { id: "pickup_en_route", urgency: "in_flight", channels: ["push", "sms", "email"], ttlSeconds: 900 },
  driver_arriving_soon: { id: "driver_arriving_soon", urgency: "in_flight", channels: ["push", "sms", "email"], ttlSeconds: 600 },
  bags_picked_up: { id: "bags_picked_up", urgency: "in_flight", channels: ["push", "sms", "email"], ttlSeconds: null },
  bags_scanned_washhq: { id: "bags_scanned_washhq", urgency: "in_flight", channels: ["push", "sms", "email"], ttlSeconds: null },
  washhq_washing_folding: { id: "washhq_washing_folding", urgency: "in_flight", channels: ["push", "email"], ttlSeconds: null },
  out_for_delivery: { id: "out_for_delivery", urgency: "in_flight", channels: ["push", "sms", "email"], ttlSeconds: 1800 },
  delivered_with_pod: { id: "delivered_with_pod", urgency: "in_flight", channels: ["push", "sms", "email"], ttlSeconds: null },
  retail_item_substitution: { id: "retail_item_substitution", urgency: "in_flight", channels: ["push", "sms", "email"], ttlSeconds: 1800 },
  // None of these is happening this minute, so they wait for morning like a check-in does.
  order_confirmed: { id: "order_confirmed", urgency: "check_in", channels: ["push", "sms", "email"], ttlSeconds: null },
  store_purchased: { id: "store_purchased", urgency: "check_in", channels: ["push", "sms", "email"], ttlSeconds: null },
  ready_for_return: { id: "ready_for_return", urgency: "check_in", channels: ["push", "sms", "email"], ttlSeconds: null },
  post_delivery_48h_check: { id: "post_delivery_48h_check", urgency: "check_in", channels: ["push", "sms", "email"], ttlSeconds: null },
};

export function isMilestone(value: string): value is Milestone {
  return (MILESTONES as readonly string[]).includes(value);
}

export function milestoneSpec(milestone: Milestone): MilestoneSpec {
  return MILESTONE_REGISTRY[milestone];
}

export function isInFlight(milestone: Milestone): boolean {
  return MILESTONE_REGISTRY[milestone].urgency === "in_flight";
}
