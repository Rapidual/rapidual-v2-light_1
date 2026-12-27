/** Transactional notification events this engine owns. */
export const NOTIFY_EVENTS = [
  "order.confirmed",
  "driver.en_route",
  "laundry.checked_in",
  "laundry.out_for_return",
  "laundry.feedback_48h",
  "report.escalated",
] as const;

export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

export type NotifyChannel = "push" | "email";

export interface NotifyFlags {
  enabled: boolean;
  push: boolean;
  email: boolean;
}

export interface NotifyFacts {
  orderId?: string | null;
  claimId?: string | null;
  userId?: string | null;
  bagCount?: number | null;
  driverName?: string | null;
  arrivalWindow?: string | null;
  customerEmail?: string | null;
  customerName?: string | null;
  issue?: string | null;
  details?: string | null;
  serviceDate?: string | null;
}

export interface NotifyRequest {
  event: NotifyEvent;
  /** Stable id for this occurrence. Retries reuse it. */
  subjectId: string;
  facts: NotifyFacts;
}

export interface PushPayload {
  token: string;
  title: string;
  body: string;
  url: string | null;
  idempotencyKey: string;
  userId: string;
}

export interface EmailPayload {
  to: string;
  from: string;
  subject: string;
  text: string;
  replyTo?: string;
  idempotencyKey: string;
}

export interface SendResult {
  ok: boolean;
  dryRun: boolean;
  provider: string;
  detail: string | null;
}

export interface PushAdapter {
  readonly name: string;
  send(payload: PushPayload): Promise<SendResult>;
}

export interface EmailAdapter {
  readonly name: string;
  send(payload: EmailPayload): Promise<SendResult>;
}

export interface IdempotencyStore {
  /** True when this key is claimed for the first time. The user is whose message it is. */
  claim(key: string, userId?: string | null): Promise<boolean>;
  release(key: string): Promise<void>;
}

export function isNotifyEvent(value: unknown): value is NotifyEvent {
  return typeof value === "string" && (NOTIFY_EVENTS as readonly string[]).includes(value);
}
