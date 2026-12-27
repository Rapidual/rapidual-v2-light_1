/**
 * Rapidual growth, referral, review, and claims policy.
 * Amounts and hours match the published Orange County rules. Change them here.
 */
import { SUPPORT_EMAIL, SUPPORT_PHONE } from "@rapidual/shared";

export const FEATURE_FLAG_KEY = "growth_referrals_claims";

/** $10 give / $10 get, in cents. */
export const REFERRAL_GIVE_CENTS = 1000;
export const REFERRAL_GET_CENTS = 1000;
export const REFERRAL_LINK_ORIGIN = "https://rapidual.com/r";

/** Public bag ladder: $7 / $6.50 / $6 / $5.50 / $5 for 1–5+ bags. */
export const BAG_BASE_CENTS = 700;
export const BAG_STEP_CENTS = 50;
export const BAG_FLOOR_CENTS = 500;
export const MAX_BAGS = 40;

export const ON_DEMAND_OPEN_HOUR = 8;
export const ON_DEMAND_CLOSE_HOUR = 20;
export const SCHEDULED_OPEN_HOUR = 8;
export const SCHEDULED_CLOSE_HOUR = 18;
/** 0 is Sunday. Scheduled driving is Monday to Friday. */
export const SCHEDULED_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];

/** Founder closed dates, December 23, 2026. Recurring month-day, Pacific. */
export const CLOSED_MONTH_DAYS: readonly string[] = ["12-25", "01-01"];

export const CARE_WINDOW_HOURS = 48;
export const LOST_DAMAGED_CAP_CENTS = 10_000;

export const FOUNDER_EMAIL = SUPPORT_EMAIL;
export const FOUNDER_PHONE = SUPPORT_PHONE;

export const CLAIM_STATUSES = [
  "submitted",
  "founder_review",
  "approved",
  "denied",
  "resolved",
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const CLAIM_TYPES = ["rewash", "refund", "lost_damaged"] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

export const REVIEW_ROUTES = ["app_store", "support"] as const;
export type ReviewRoute = (typeof REVIEW_ROUTES)[number];
