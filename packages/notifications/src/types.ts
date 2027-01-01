/** Shared types for the customer communications engine. */

export const MILESTONES = [
  "pickup_en_route",
  "driver_arriving_soon",
  "bags_picked_up",
  "bags_scanned_washhq",
  "washhq_washing_folding",
  "out_for_delivery",
  "delivered_with_pod",
  "retail_item_substitution",
  "post_delivery_48h_check",
  "order_confirmed",
  "store_purchased",
  "ready_for_return",
] as const;

export type Milestone = (typeof MILESTONES)[number];

export const CHANNELS = ["push", "sms", "email"] as const;
export type Channel = (typeof CHANNELS)[number];

export type Urgency = "in_flight" | "check_in";

export type OutboxStatus =
  | "pending"
  | "sending"
  | "sent"
  | "deferred"
  | "skipped"
  | "failed"
  | "dead";

export interface MilestoneFacts {
  orderId: string;
  driverName?: string | null;
  bagCount?: number | null;
  etaMinutes?: number | null;
  podUrl?: string | null;
  originalItem?: string | null;
  substituteItem?: string | null;
  approvalUrl?: string | null;
  trackUrl?: string | null;
}

export interface ChannelPreferences {
  pushEnabled: boolean;
  smsEnabled: boolean;
  emailEnabled: boolean;
  /** When true, in-flight delivery alerts may send outside the 8 AM–8 PM PT window. */
  inFlightAlerts: boolean;
}

export const DEFAULT_PREFERENCES: ChannelPreferences = {
  pushEnabled: true,
  smsEnabled: false,
  emailEnabled: true,
  inFlightAlerts: true,
};

export interface RenderedMessage {
  milestone: Milestone;
  channel: Channel;
  title: string;
  body: string;
  sms: string;
  emailSubject: string;
  emailText: string;
  emailHtml: string;
}

export type FailureClass = "transient" | "permanent";

export interface ProviderSuccess {
  ok: true;
  dryRun: boolean;
  providerMessageId: string;
}

export interface ProviderFailure {
  ok: false;
  dryRun: boolean;
  errorCode: string;
  errorMessage: string;
  failureClass: FailureClass;
  deactivateToken?: boolean;
}

export type ProviderResult = ProviderSuccess | ProviderFailure;

export interface OutboxRow {
  id: string;
  idempotencyKey: string;
  orderId: string;
  userId: string;
  milestone: Milestone;
  channel: Channel;
  status: OutboxStatus;
  attemptCount: number;
  nextAttemptAt: string | null;
  providerMessageId: string | null;
  errorCode: string | null;
  facts: MilestoneFacts;
}

export interface DispatchDecision {
  action: "send" | "skip" | "defer" | "dedupe";
  reason: string;
  nextAttemptAt?: string;
}
