import { describe, expect, it } from "vitest";
import {
  CARE_WINDOW_HOURS,
  DAMAGE_CAP_CENTS,
  captureKind,
  captureWithinHold,
  careWindowOpen,
  damageWithinCap,
  isRefundWebhookEvent,
  paymentLifecycleEnabled,
} from "./paymentLifecycle.ts";

describe("payment lifecycle guard", () => {
  it("stays off unless enabled is true", () => {
    expect(paymentLifecycleEnabled(null)).toBe(false);
    expect(paymentLifecycleEnabled({ enabled: false })).toBe(false);
    expect(paymentLifecycleEnabled({ enabled: "true" })).toBe(false);
    expect(paymentLifecycleEnabled({ enabled: true })).toBe(true);
  });

  it("allows a full or partial capture and refuses more than the hold", () => {
    expect(captureWithinHold(2500, 2500)).toBe(true);
    expect(captureKind(2500, 1800)).toBe("partial_capture");
    expect(captureKind(2500, 2500)).toBe("capture");
    expect(captureWithinHold(2500, 2501)).toBe(false);
    expect(captureWithinHold(2500, 0)).toBe(false);
    expect(captureKind(2500, 2600)).toBe(null);
  });

  it("keeps the rewash and full-refund window at 48 hours", () => {
    const home = Date.parse("2026-06-01T18:00:00Z");
    expect(CARE_WINDOW_HOURS).toBe(48);
    expect(careWindowOpen(home, home + 47 * 60 * 60 * 1000)).toBe(true);
    expect(careWindowOpen(home, home + 48 * 60 * 60 * 1000)).toBe(false);
  });

  it("caps lost or damaged coverage at $100 per order", () => {
    expect(DAMAGE_CAP_CENTS).toBe(10_000);
    expect(damageWithinCap(0, 10_000)).toBe(true);
    expect(damageWithinCap(9_000, 1_000)).toBe(true);
    expect(damageWithinCap(9_000, 1_001)).toBe(false);
    expect(damageWithinCap(10_000, 1)).toBe(false);
  });

  it("names the four refund webhook events", () => {
    expect(isRefundWebhookEvent("charge.refunded")).toBe(true);
    expect(isRefundWebhookEvent("refund.updated")).toBe(true);
    expect(isRefundWebhookEvent("refund.failed")).toBe(true);
    expect(isRefundWebhookEvent("charge.refund.updated")).toBe(true);
    expect(isRefundWebhookEvent("payment_intent.succeeded")).toBe(false);
  });
});
