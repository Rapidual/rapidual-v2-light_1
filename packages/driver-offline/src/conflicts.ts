import type { ApplyResult, BagCustody, DriverAction, ServerSnapshot, StopStatus } from "./types";

const STOP_RANK: Record<StopStatus, number> = {
  pending: 0,
  enroute: 1,
  completed: 2,
  exception: 2,
};

const CUSTODY_RANK: Record<BagCustody, number> = {
  tagged: 0,
  picked_up: 1,
  at_washhq: 2,
  counted: 3,
  washing: 4,
  ready: 5,
  out_for_delivery: 6,
  delivered: 7,
};

export type Decision =
  | { kind: "apply" }
  | { kind: "already_done" }
  | { kind: "conflict"; result: Extract<ApplyResult, { result: "conflict" }> };

const conflict = (kind: Extract<ApplyResult, { result: "conflict" }>["kind"], message: string): Decision => ({
  kind: "conflict",
  result: { result: "conflict", kind, message },
});

/**
 * Never overwrite a newer server state. A stop that was canceled or given to
 * another driver becomes an actionable conflict instead of a silent write.
 */
export function decide(userId: string, action: DriverAction, snapshot: ServerSnapshot): Decision {
  if (action.type === "gps_breadcrumb") return { kind: "apply" };

  if (action.type === "washhq_intake" || action.type === "washhq_handoff") {
    const bag = snapshot.bag;
    if (!bag) return conflict("refused", "That bag tag isn't on a Rapidual order.");
    if (action.type === "washhq_intake") {
      if (CUSTODY_RANK[bag.custody] >= CUSTODY_RANK.at_washhq) return { kind: "already_done" };
      if (bag.custody !== "picked_up" && bag.custody !== "tagged") {
        return conflict("stale", `Bag ${bag.tag} is already ${bag.custody.replaceAll("_", " ")}.`);
      }
      return { kind: "apply" };
    }
    if (bag.custody === "ready" || bag.custody === "out_for_delivery" || bag.custody === "delivered") return { kind: "already_done" };
    if (bag.custody !== "washing") return conflict("stale", `Bag ${bag.tag} isn't ready to hand off.`);
    return { kind: "apply" };
  }

  const stop = snapshot.stop;
  if (!stop) return conflict("canceled", "This stop is no longer on a route. Dispatch may have canceled it.");
  if (stop.orderCanceled) return conflict("canceled", "This order was canceled. Don't complete the stop.");
  if (stop.assignedDriverId && stop.assignedDriverId !== userId) {
    return conflict("reassigned", "This stop was given to another driver. Your queued work for it wasn't sent.");
  }

  if (action.type === "arrived") {
    if (STOP_RANK[stop.status] >= STOP_RANK.enroute) return { kind: "already_done" };
    return { kind: "apply" };
  }

  if (action.type === "stop_status") {
    if (stop.status === "exception") return conflict("stale", "This stop already has a problem recorded.");
    if (action.to === "enroute") {
      if (stop.status === "enroute" || stop.status === "completed") return { kind: "already_done" };
      return { kind: "apply" };
    }
    if (stop.status === "completed") return { kind: "already_done" };
    return { kind: "apply" };
  }

  if (action.type === "stop_problem") {
    if (stop.status === "exception") return { kind: "already_done" };
    if (stop.status === "completed") return conflict("stale", "This stop is already completed.");
    return { kind: "apply" };
  }

  if (action.type === "bag_scan" || action.type === "proof_photo") {
    if (stop.status === "completed" || stop.status === "exception") return { kind: "already_done" };
    return { kind: "apply" };
  }

  return { kind: "apply" };
}
