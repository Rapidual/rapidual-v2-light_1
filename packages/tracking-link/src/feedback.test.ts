import { describe, expect, it } from "vitest";
import { canSubmitFeedback, validateFeedback, validateRating, validateTipSelection } from "./feedback.ts";

describe("post-delivery feedback", () => {
  it("accepts a 1 to 5 star rating and an optional driver tip", () => {
    expect(validateRating(5)).toBe(5);
    expect(validateRating(0)).toBeNull();
    expect(validateTipSelection(undefined)).toBe(0);
    expect(validateTipSelection(0)).toBe(0);
    expect(validateTipSelection(400)).toBe(400);
    expect(validateTipSelection(49)).toBeNull();
    expect(validateFeedback({ rating: 4, tipCents: 200, comment: " On time ", supportRequested: true })).toEqual({
      ok: true,
      rating: 4,
      tipCents: 200,
      comment: "On time",
      supportRequested: true,
    });
  });

  it("rejects a missing rating, a bad tip, and a long comment", () => {
    expect(validateFeedback({ rating: "5" }).ok).toBe(false);
    expect(validateFeedback({ rating: 5, tipCents: 12 }).ok).toBe(false);
    expect(validateFeedback({ rating: 3, comment: "x".repeat(501) }).ok).toBe(false);
  });

  it("allows feedback only after delivery and only once", () => {
    expect(canSubmitFeedback(true, false)).toBe(true);
    expect(canSubmitFeedback(false, false)).toBe(false);
    expect(canSubmitFeedback(true, true)).toBe(false);
  });
});
