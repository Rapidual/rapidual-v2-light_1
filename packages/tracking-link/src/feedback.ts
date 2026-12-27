/** Post-delivery rating, optional tip, and support escalation. Tips go 100% to the driver. */

export const TIP_PRESETS_CENTS = [0, 200, 400, 600] as const;
export const TIP_MIN_CENTS = 50;
export const TIP_MAX_CENTS = 20_000;
export const COMMENT_MAX = 500;
export const CARE_WINDOW_HOURS = 48;

export interface FeedbackInput {
  rating: unknown;
  tipCents?: unknown;
  comment?: unknown;
  supportRequested?: unknown;
}

export type FeedbackValidation =
  | {
      ok: true;
      rating: number;
      tipCents: number;
      comment: string | null;
      supportRequested: boolean;
    }
  | { ok: false; message: string };

export function validateRating(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 5) return null;
  return value;
}

export function validateTipSelection(value: unknown): number | null {
  if (value == null || value === "") return 0;
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value === 0) return 0;
  if (value < TIP_MIN_CENTS || value > TIP_MAX_CENTS) return null;
  return value;
}

export function validateFeedback(input: FeedbackInput): FeedbackValidation {
  const rating = validateRating(input.rating);
  if (rating == null) return { ok: false, message: "Pick a rating from 1 to 5 stars." };
  const tipCents = validateTipSelection(input.tipCents ?? 0);
  if (tipCents == null) return { ok: false, message: "That tip amount is not valid." };
  const rawComment = typeof input.comment === "string" ? input.comment.trim() : "";
  if (rawComment.length > COMMENT_MAX) return { ok: false, message: "Keep the comment under 500 characters." };
  const supportRequested = input.supportRequested === true;
  return {
    ok: true,
    rating,
    tipCents,
    comment: rawComment ? rawComment : null,
    supportRequested,
  };
}

export function canSubmitFeedback(delivered: boolean, alreadyRated: boolean): boolean {
  return delivered && !alreadyRated;
}
