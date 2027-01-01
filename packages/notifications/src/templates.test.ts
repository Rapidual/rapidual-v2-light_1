import { describe, expect, it } from "vitest";
import { SUPPORT_EMAIL, SUPPORT_PHONE } from "@rapidual/shared";
import { MILESTONES } from "./types.ts";
import { renderAllChannels, renderMilestone } from "./templates.ts";
import { supportContactLine } from "./supportLine.ts";

const FACTS = {
  orderId: "11111111-1111-4111-8111-111111111111",
  driverName: "Alex Rivera",
  bagCount: 2,
  etaMinutes: 5,
  podUrl: "https://rapidual.test/pod/abc",
  originalItem: "Oat milk",
  substituteItem: "Almond milk",
  approvalUrl: "https://rapidual.test/approve/abc",
  trackUrl: "https://rapidual.test/track/abc",
};

describe("milestone templates", () => {
  it("renders every milestone on every channel", () => {
    for (const milestone of MILESTONES) {
      const rendered = renderAllChannels(milestone, FACTS);
      for (const channel of ["push", "sms", "email"] as const) {
        const message = rendered[channel];
        expect(message.title.length).toBeGreaterThan(0);
        expect(message.body.length).toBeGreaterThan(0);
        expect(message.sms.length).toBeGreaterThan(0);
        expect(message.emailHtml).toContain("Rapidual");
        expect(message.emailText).toContain(SUPPORT_PHONE);
        expect(message.emailText).toContain(SUPPORT_EMAIL);
      }
    }
  });

  it("puts the proof-of-delivery photo link in the delivered copy", () => {
    const sms = renderMilestone("delivered_with_pod", "sms", FACTS);
    expect(sms.sms).toContain(FACTS.podUrl);
    expect(sms.emailHtml).toContain(FACTS.podUrl);
  });

  it("asks the customer to approve a substitution", () => {
    const push = renderMilestone("retail_item_substitution", "push", FACTS);
    expect(push.title).toMatch(/substitution/i);
    expect(push.body).toContain("Oat milk");
    expect(push.body).toContain("Almond milk");
  });

  it("offers the 48-hour rewash or refund check-in", () => {
    const email = renderMilestone("post_delivery_48h_check", "email", FACTS);
    expect(email.body).toMatch(/rewash/i);
    expect(email.body).toMatch(/refund/i);
    expect(email.body).toMatch(/48 hours/);
  });

  it("formats support contact from the shared module", () => {
    expect(supportContactLine()).toContain(SUPPORT_PHONE);
    expect(supportContactLine()).toContain(SUPPORT_EMAIL);
  });
});
