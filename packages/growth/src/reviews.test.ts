import { describe, expect, it } from "vitest";
import { FOUNDER_EMAIL, FOUNDER_PHONE } from "./policy.ts";
import { routePostDeliveryReview } from "./reviews.ts";

describe("post-delivery review routing", () => {
  it("sends 5 stars with no issue to the App Store prompt", () => {
    const routed = routePostDeliveryReview({ stars: 5, tipCents: 400 });
    expect(routed).toMatchObject({
      route: "app_store",
      promptAppStore: true,
      tipCents: 400,
      supportEmail: null,
    });
  });

  it("sends 4 stars or fewer to Thomas privately", () => {
    for (const stars of [1, 2, 3, 4]) {
      const routed = routePostDeliveryReview({ stars });
      expect(routed).toMatchObject({
        route: "support",
        promptAppStore: false,
        supportEmail: FOUNDER_EMAIL,
        supportPhone: FOUNDER_PHONE,
      });
    }
  });

  it("sends a 5-star rating with an issue report to support, not the store", () => {
    const routed = routePostDeliveryReview({ stars: 5, issueReport: "A shirt is missing." });
    expect(routed).toMatchObject({
      route: "support",
      promptAppStore: false,
      issueReport: "A shirt is missing.",
      supportEmail: "thomas@rapidual.com",
      supportPhone: "(714) 321-1421",
    });
  });

  it("refuses a rating outside 1 to 5", () => {
    expect(routePostDeliveryReview({ stars: 0 })).toMatchObject({ ok: false });
    expect(routePostDeliveryReview({ stars: 6 })).toMatchObject({ ok: false });
  });
});
