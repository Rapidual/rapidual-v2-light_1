import type { DriverAction } from "./types";

const tag = (value: string) => value.trim().toUpperCase();

/**
 * Same driver action always gets the same key, so a crash mid-send can replay
 * without creating a second server write.
 */
export function idempotencyKey(userId: string, action: DriverAction): string {
  switch (action.type) {
    case "arrived":
      return `arrived:${userId}:${action.stopId}`;
    case "stop_status":
      return `stop_status:${userId}:${action.stopId}:${action.to}`;
    case "stop_problem":
      return `stop_problem:${userId}:${action.stopId}:${action.exception}`;
    case "bag_scan":
      return `bag_scan:${userId}:${action.stopId}:${tag(action.tag)}`;
    case "proof_photo":
      return `proof_photo:${userId}:${action.stopId}:${action.path}`;
    case "washhq_intake":
      return `washhq_intake:${userId}:${tag(action.tag)}`;
    case "washhq_handoff":
      return `washhq_handoff:${userId}:${tag(action.tag)}`;
    case "gps_breadcrumb":
      return `gps:${userId}:${action.observedAt}:${action.lat.toFixed(5)}:${action.lng.toFixed(5)}`;
  }
}

export function stopIdOf(action: DriverAction): string | null {
  switch (action.type) {
    case "arrived":
    case "stop_status":
    case "stop_problem":
    case "bag_scan":
    case "proof_photo":
      return action.stopId;
    default:
      return null;
  }
}

export function actionLabel(action: DriverAction): string {
  switch (action.type) {
    case "arrived":
      return "Arrived at stop";
    case "stop_status":
      return action.to === "enroute" ? "Started stop" : "Completed stop";
    case "stop_problem":
      return "Reported a problem";
    case "bag_scan":
      return `Scanned bag ${tag(action.tag)}`;
    case "proof_photo":
      return "Proof of delivery photo";
    case "washhq_intake":
      return `WashHQ intake ${tag(action.tag)}`;
    case "washhq_handoff":
      return `WashHQ handoff ${tag(action.tag)}`;
    case "gps_breadcrumb":
      return "GPS checkpoint";
  }
}
