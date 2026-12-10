import type { ActivityStatus } from "@/mock/activity";

/** Counted charges the customer can still act on. */
export const UNPAID_CHARGE_STATUSES = ["payment_needed", "authentication_required"] as const;

export type UnpaidChargeKind = (typeof UNPAID_CHARGE_STATUSES)[number];

export interface UnpaidCharge {
  kind: UnpaidChargeKind;
  orderId: string;
  amountCents: number;
  bagCount: number;
  scheduledFor: string;
  brand: string;
  last4: string;
  /** Payment-needed orders can block another pickup. 3DS does not. */
  blockBooking: boolean;
  /** Set when the order row already includes Stripe's PaymentIntent client secret. */
  clientSecret: string | null;
}

export interface UnpaidChargeRow {
  id?: unknown;
  amount_cents?: unknown;
  bag_count?: unknown;
  scheduled_for?: unknown;
  stripe_payment_method_id?: unknown;
  payment_status?: unknown;
  counted_at?: unknown;
  paid?: unknown;
  client_secret?: unknown;
}

export function unpaidChargeKind(status: unknown): UnpaidChargeKind | null {
  if (status === "payment_needed" || status === "authentication_required") return status;
  return null;
}

export function clientSecretFromRow(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Maps one orders row into the banner model.
 * `bookingBlocked` is the laundry config flag and applies only to payment_needed.
 */
export function mapUnpaidChargeRow(
  row: UnpaidChargeRow,
  card: { brand: string; last4: string } | null,
  bookingBlocked: boolean,
): UnpaidCharge | null {
  const kind = unpaidChargeKind(row.payment_status);
  if (!kind || row.paid === true) return null;
  if (typeof row.id !== "string" || row.id.length === 0) return null;
  if (typeof row.amount_cents !== "number" || !Number.isInteger(row.amount_cents)) return null;
  if (typeof row.bag_count !== "number" || row.bag_count < 1) return null;
  if (typeof row.scheduled_for !== "string" || row.scheduled_for.length === 0) return null;
  if (typeof row.counted_at !== "string" || row.counted_at.length === 0) return null;
  if (typeof row.stripe_payment_method_id !== "string" || row.stripe_payment_method_id.length === 0) return null;
  if (!card?.brand || !card.last4) return null;
  return {
    kind,
    orderId: row.id,
    amountCents: row.amount_cents,
    bagCount: row.bag_count,
    scheduledFor: row.scheduled_for,
    brand: card.brand,
    last4: card.last4,
    blockBooking: kind === "payment_needed" ? bookingBlocked : false,
    clientSecret: clientSecretFromRow(row.client_secret),
  };
}

export function orderPaymentStatusCopy(status: string | null | undefined): string | null {
  if (status === "authentication_required") return "Verify your card";
  if (status === "payment_needed") return "Payment needed";
  return null;
}

export function laundryActivitySubtitle(input: {
  bagCount: number;
  activityStatus: ActivityStatus;
  counted: boolean;
  paymentStatus: unknown;
}): string {
  const bags = `${input.bagCount} bag${input.bagCount === 1 ? "" : "s"}`;
  const stage = input.activityStatus === "in_progress"
    ? "In progress"
    : input.activityStatus === "upcoming"
      ? "Scheduled"
      : "Delivered";
  if (input.paymentStatus === "authentication_required") {
    return `${bags} · ${stage} · Verify your card`;
  }
  return `${bags} · ${stage}${input.counted ? "" : " · billed after count"}`;
}

export function receiptAttentionCopy(charge: Pick<UnpaidCharge, "kind" | "brand" | "last4">): string {
  const card = `${charge.brand} •• ${charge.last4}`;
  if (charge.kind === "authentication_required") {
    return `Your bank needs to verify ${card} for this laundry charge. Verify the card and we'll finish it.`;
  }
  return `We couldn't charge ${card}. We'll return your bags anyway. We'll retry automatically.`;
}

export function countedChargeStatus(kind: UnpaidChargeKind, bagCount: number): string {
  const bags = `Counted ${bagCount} bag${bagCount === 1 ? "" : "s"}`;
  if (kind === "authentication_required") return `${bags} · Verify your card · View receipt`;
  return `${bags} · payment needed · View receipt`;
}

/** PostgREST / Postgres errors when orders.client_secret is not in this schema. */
export function missingClientSecretColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  const namesColumn = /client_secret/i.test(message);
  return namesColumn && (error.code === "42703" || error.code === "PGRST204" || message.length > 0);
}
