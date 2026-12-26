export type Cadence = "weekly" | "biweekly";
export type SubscriptionStatus = "active" | "paused" | "canceled";
export type PickupWindowId = "am-8" | "mid" | "aft";
export type MemberRole = "owner" | "member";
export type B2BOrgType = "airbnb" | "gym" | "salon" | "boutique_hotel" | "other";
export type B2BPricingKind = "per_bag" | "flat_monthly";
export type InvoiceTerms = "net15" | "net30";
export type OccurrenceSource = "consumer" | "b2b";
export type OccurrenceStatus = "draft" | "scheduled" | "skipped" | "canceled";
export type LedgerKind = "purchase" | "redeem" | "refund" | "expire" | "adjust";

export const PICKUP_WINDOW_IDS: readonly PickupWindowId[] = ["am-8", "mid", "aft"];
export const B2B_ORG_TYPES: readonly B2BOrgType[] = ["airbnb", "gym", "salon", "boutique_hotel", "other"];
export const DEFAULT_CLOSED_DATES: readonly string[] = ["2026-12-25", "2027-01-01"];
export const DEFAULT_HORIZON_DAYS = 28;
export const SKIP_CUTOFF_HOUR = 18;

export interface PlanDiscount {
  /** Basis points off the ladder subtotal. 1000 = 10%. */
  percentBps?: number;
  /** Flat cents off the ladder subtotal. Applied after percent. */
  cents?: number;
}

export interface HouseholdMember {
  userId: string;
  role: MemberRole;
}

export interface LaundrySubscription {
  id: string;
  userId: string;
  status: SubscriptionStatus;
  cadence: Cadence;
  pickupWeekday: number;
  windowId: PickupWindowId;
  bagsPerPickup: number;
  addressId: string;
  zip: string;
  discount: PlanDiscount;
  pausedUntil: string | null;
  anchorDate: string;
  members: HouseholdMember[];
}

export interface SubscriptionSkip {
  subscriptionId: string;
  pickupOn: string;
}

export interface PrepaidBundle {
  id: string;
  userId: string;
  bagsPurchased: number;
  bagsRemaining: number;
  priceCents: number;
  expiresOn: string | null;
}

export interface LedgerEntry {
  id: string;
  bundleId: string;
  userId: string;
  kind: LedgerKind;
  bagsDelta: number;
  remainingAfter: number;
  idempotencyKey: string;
  occurrenceId?: string | null;
}

export interface B2BAccount {
  id: string;
  ownerUserId: string;
  orgName: string;
  orgType: B2BOrgType;
  pricingKind: B2BPricingKind;
  perBagCents: number | null;
  flatMonthlyCents: number | null;
  terms: InvoiceTerms;
  stripeCustomerId: string | null;
  status: "active" | "paused" | "closed";
}

export interface B2BLocation {
  id: string;
  accountId: string;
  label: string;
  line1: string;
  city: string;
  zip: string;
  pickupWeekday: number;
  windowId: PickupWindowId;
  bagsPerPickup: number;
  cadence: Cadence;
  anchorDate: string;
  active: boolean;
}

export interface RecurringOccurrence {
  id: string;
  source: OccurrenceSource;
  sourceId: string;
  locationId: string | null;
  ownerUserId: string;
  pickupOn: string;
  returnOn: string;
  windowId: PickupWindowId;
  bags: number;
  status: OccurrenceStatus;
  idempotencyKey: string;
}

export interface EngineResult<T> {
  ok: true;
  value: T;
}

export interface EngineError {
  ok: false;
  code: string;
  message: string;
}

export type EngineOutcome<T> = EngineResult<T> | EngineError;

export function ok<T>(value: T): EngineResult<T> {
  return { ok: true, value };
}

export function err(code: string, message: string): EngineError {
  return { ok: false, code, message };
}
