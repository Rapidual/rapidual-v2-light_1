import type { OrderStage } from "@rapidual/shared";
import { ORDER_STAGE_ORDER } from "@rapidual/shared";

export type TrackingKind = "laundry" | "retail" | "shop";
export type StepState = "done" | "now" | "upcoming";

export interface TimelineStep {
  id: string;
  label: string;
  state: StepState;
}

export const LAUNDRY_STEPS = [
  { id: "pickup_scheduled", label: "Pickup scheduled" },
  { id: "driver_en_route", label: "Driver en route" },
  { id: "bags_picked_up", label: "Bags picked up" },
  { id: "washhq_intake", label: "WashHQ intake" },
  { id: "washing_folding", label: "Washing & folding" },
  { id: "out_for_delivery", label: "Out for delivery" },
  { id: "delivered", label: "Delivered" },
] as const;

export const RETAIL_STEPS = [
  { id: "order_placed", label: "Order placed" },
  { id: "preparing", label: "Store preparing" },
  { id: "driver_en_route", label: "Driver en route" },
  { id: "out_for_delivery", label: "Out for delivery" },
  { id: "delivered", label: "Delivered" },
] as const;

const LAUNDRY_STAGE_TO_STEP: Record<OrderStage, (typeof LAUNDRY_STEPS)[number]["id"]> = {
  scheduled: "pickup_scheduled",
  driver_enroute_pickup: "driver_en_route",
  picked_up: "bags_picked_up",
  at_washhq: "washhq_intake",
  washing: "washing_folding",
  folding: "washing_folding",
  quality_check: "washing_folding",
  driver_enroute_delivery: "out_for_delivery",
  delivered: "delivered",
};

export const WASHHQ_STAGE_LABEL: Record<string, string> = {
  tagged: "Tagged",
  picked_up: "Picked up",
  at_washhq: "At WashHQ",
  counted: "Counted at WashHQ",
  washing: "Washing",
  ready: "Washed and folded",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
};

export function isOrderStage(value: unknown): value is OrderStage {
  return typeof value === "string" && (ORDER_STAGE_ORDER as string[]).includes(value);
}

export function laundryStepId(stage: OrderStage): (typeof LAUNDRY_STEPS)[number]["id"] {
  return LAUNDRY_STAGE_TO_STEP[stage];
}

export function laundryTimeline(stage: OrderStage): TimelineStep[] {
  const current = laundryStepId(stage);
  const index = LAUNDRY_STEPS.findIndex((step) => step.id === current);
  return LAUNDRY_STEPS.map((step, i) => ({
    id: step.id,
    label: step.label,
    state: i < index ? "done" : i === index ? "now" : "upcoming",
  }));
}

export type RetailProgress =
  | "placed"
  | "preparing"
  | "driver_en_route"
  | "out_for_delivery"
  | "delivered"
  | "canceled";

export function retailProgressFromShop(state: string | null, delivery: string | null): RetailProgress {
  if (state === "canceled" || state === "expired" || delivery === "closed") return "canceled";
  if (delivery === "delivered") return "delivered";
  if (delivery === "on_the_way") return "out_for_delivery";
  if (delivery === "waiting" || state === "confirmed") return "preparing";
  return "placed";
}

export function retailProgressFromRetail(status: string | null): RetailProgress {
  if (status === "canceled") return "canceled";
  if (status === "delivered") return "delivered";
  if (status === "out_for_delivery") return "out_for_delivery";
  if (status === "paid") return "preparing";
  return "placed";
}

export function retailTimeline(progress: RetailProgress): TimelineStep[] {
  if (progress === "canceled") {
    return RETAIL_STEPS.map((step) => ({ id: step.id, label: step.label, state: "upcoming" as const }));
  }
  const current =
    progress === "placed"
      ? "order_placed"
      : progress === "preparing"
        ? "preparing"
        : progress === "driver_en_route"
          ? "driver_en_route"
          : progress === "out_for_delivery"
            ? "out_for_delivery"
            : "delivered";
  const index = RETAIL_STEPS.findIndex((step) => step.id === current);
  return RETAIL_STEPS.map((step, i) => ({
    id: step.id,
    label: step.label,
    state: i < index ? "done" : i === index ? "now" : "upcoming",
  }));
}

export function laundryStatusLabel(stage: OrderStage): string {
  return LAUNDRY_STEPS.find((step) => step.id === laundryStepId(stage))?.label ?? "Pickup scheduled";
}

export function retailStatusLabel(progress: RetailProgress): string {
  if (progress === "canceled") return "Canceled";
  return RETAIL_STEPS.find((step) => {
    if (progress === "placed") return step.id === "order_placed";
    if (progress === "preparing") return step.id === "preparing";
    if (progress === "driver_en_route") return step.id === "driver_en_route";
    if (progress === "out_for_delivery") return step.id === "out_for_delivery";
    return step.id === "delivered";
  })?.label ?? "Order placed";
}

export function washHqBadge(custody: string | null | undefined, bagCount: number | null): string | null {
  if (!custody && bagCount == null) return null;
  const stage = custody ? (WASHHQ_STAGE_LABEL[custody] ?? custody.replace(/_/g, " ")) : null;
  if (bagCount != null && stage) return `${bagCount} ${bagCount === 1 ? "bag" : "bags"} · ${stage}`;
  if (bagCount != null) return `${bagCount} ${bagCount === 1 ? "bag" : "bags"}`;
  return stage;
}
