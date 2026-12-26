/** Driver mutations that must survive a dead zone and replay in order. */

export type StopStatus = "pending" | "enroute" | "completed" | "exception";
export type StopException = "no_show" | "wrong_bag_count" | "damaged";
export type BagCustody =
  | "tagged"
  | "picked_up"
  | "at_washhq"
  | "counted"
  | "washing"
  | "ready"
  | "out_for_delivery"
  | "delivered";

export type DriverAction =
  | { type: "arrived"; stopId: string; lat: number | null; lng: number | null; observedAt: string; source: "tap" | "geofence" }
  | { type: "stop_status"; stopId: string; to: "enroute" | "completed" }
  | { type: "stop_problem"; stopId: string; exception: StopException; note: string | null }
  | { type: "bag_scan"; stopId: string; tag: string }
  | { type: "proof_photo"; stopId: string; uri: string; path: string; orderId: string | null; stage: string | null }
  | { type: "washhq_intake"; tag: string }
  | { type: "washhq_handoff"; tag: string }
  | { type: "gps_breadcrumb"; lat: number; lng: number; heading: number | null; accuracyM: number | null; observedAt: string; routeId: string | null };

export type QueueStatus = "pending" | "in_flight" | "conflict";

export interface QueuedAction {
  id: string;
  seq: number;
  userId: string;
  createdAt: string;
  tries: number;
  nextAttemptAt: number;
  status: QueueStatus;
  action: DriverAction;
}

export type ConflictKind = "canceled" | "reassigned" | "stale" | "refused";

export interface QueueConflict {
  id: string;
  userId: string;
  stopId: string | null;
  kind: ConflictKind;
  message: string;
  action: DriverAction;
  at: string;
}

export interface QueueSnapshot {
  nextSeq: number;
  items: QueuedAction[];
  conflicts: QueueConflict[];
}

export interface StopSnapshot {
  id: string;
  status: StopStatus;
  assignedDriverId: string | null;
  orderCanceled?: boolean;
}

export interface BagSnapshot {
  tag: string;
  custody: BagCustody;
  orderId: string | null;
}

export interface ServerSnapshot {
  stop?: StopSnapshot | null;
  bag?: BagSnapshot | null;
}

export type ApplyResult =
  | { result: "sent" }
  | { result: "retry"; busy?: boolean }
  | { result: "conflict"; kind: ConflictKind; message: string };

export interface ActionTransport {
  inspect(userId: string, action: DriverAction): Promise<ServerSnapshot | "offline">;
  apply(userId: string, action: DriverAction): Promise<ApplyResult>;
}

export interface Clock {
  now(): number;
  iso(): string;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  iso: () => new Date().toISOString(),
};

export interface QueueStorage {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
}

export type Connectivity = "online" | "offline";

export interface SyncStatus {
  connectivity: Connectivity;
  pending: number;
  conflicts: number;
  syncing: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}
