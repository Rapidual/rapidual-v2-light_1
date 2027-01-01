import { describe, expect, it } from "vitest";
import { canSubmitFeedback, validateFeedback, validateRating } from "./feedback.ts";

describe("post-delivery feedback", () => {
  it("accepts a 1 to 5 star rating", () => {
    expect(validateRating(5)).toBe(5);
    expect(validateRating(0)).toBeNull();
    expect(validateFeedback({ rating: 4, comment: " On time ", supportRequested: true })).toEqual({
      ok: true,
      rating: 4,
      comment: "On time",
      supportRequested: true,
    });
  });

  it("rejects a missing rating and a long comment", () => {
    expect(validateFeedback({ rating: "5" }).ok).toBe(false);
    expect(validateFeedback({ rating: 3, comment: "x".repeat(501) }).ok).toBe(false);
  });

  it("allows feedback only after delivery and only once", () => {
    expect(canSubmitFeedback(true, false)).toBe(true);
    expect(canSubmitFeedback(false, false)).toBe(false);
    expect(canSubmitFeedback(true, true)).toBe(false);
  });
});
