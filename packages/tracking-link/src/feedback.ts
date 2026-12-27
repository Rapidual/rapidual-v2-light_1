/** Post-delivery rating and support escalation. A tip is paid by itself: see tips.ts. */

export const COMMENT_MAX = 500;
export const CARE_WINDOW_HOURS = 48;

export interface FeedbackInput {
  rating: unknown;
  comment?: unknown;
  supportRequested?: unknown;
}

export type FeedbackValidation =
  | {
      ok: true;
      rating: number;
      comment: string | null;
      supportRequested: boolean;
    }
  | { ok: false; message: string };

export function validateRating(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 5) return null;
  return value;
}

export function validateFeedback(input: FeedbackInput): FeedbackValidation {
  const rating = validateRating(input.rating);
  if (rating == null) return { ok: false, message: "Pick a rating from 1 to 5 stars." };
  const rawComment = typeof input.comment === "string" ? input.comment.trim() : "";
  if (rawComment.length > COMMENT_MAX) return { ok: false, message: "Keep the comment under 500 characters." };
  const supportRequested = input.supportRequested === true;
  return {
    ok: true,
    rating,
    comment: rawComment ? rawComment : null,
    supportRequested,
  };
}

export function canSubmitFeedback(delivered: boolean, alreadyRated: boolean): boolean {
  return delivered && !alreadyRated;
}
