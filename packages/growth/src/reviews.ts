import { FOUNDER_EMAIL, FOUNDER_PHONE, type ReviewRoute } from "./policy.ts";

export interface ReviewInput {
  stars: number;
  issueReport?: string | null;
  tipCents?: number | null;
}

export interface ReviewRouteResult {
  stars: number;
  tipCents: number;
  issueReport: string | null;
  route: ReviewRoute;
  promptAppStore: boolean;
  supportEmail: string | null;
  supportPhone: string | null;
}

const TIP_MAX_CENTS = 10_000;

export function normalizeStars(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
}

export function normalizeTipCents(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return 0;
  return Math.min(value, TIP_MAX_CENTS);
}

export function normalizeIssue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= 2 ? text.slice(0, 500) : null;
}

/**
 * 5 stars with no issue go to the native App Store prompt.
 * 4 stars or fewer, or any issue report, go to Thomas's private queue.
 */
export function routePostDeliveryReview(input: ReviewInput): ReviewRouteResult | { ok: false; message: string } {
  const stars = normalizeStars(input.stars);
  if (stars == null) return { ok: false, message: "Pick a rating from 1 to 5 stars." };
  const issueReport = normalizeIssue(input.issueReport);
  const tipCents = normalizeTipCents(input.tipCents ?? 0);
  const unhappy = stars <= 4 || issueReport != null;
  return {
    stars,
    tipCents,
    issueReport,
    route: unhappy ? "support" : "app_store",
    promptAppStore: !unhappy,
    supportEmail: unhappy ? FOUNDER_EMAIL : null,
    supportPhone: unhappy ? FOUNDER_PHONE : null,
  };
}

export function isReviewRoute(value: unknown): value is ReviewRouteResult {
  return typeof value === "object" && value !== null && "route" in value;
}
