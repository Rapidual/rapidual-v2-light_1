import { describe, expect, it } from "vitest";
import {
  chargedCentsOf,
  parseEarnings,
  pendingCentsOf,
  tipAccessibilityLabel,
  type EarningTip,
  FAILED_TIP_DETAIL,
} from "./earnings";
import { EARNINGS_WEEK_START_ISODOW, weekEndOn, weekStartOn } from "./earningsWeek";

const failed: EarningTip = {
  orderId: "failed-order",
  city: "Irvine",
  status: "not_charged",
  chargedCents: 0,
  pendingCents: 0,
  displayCents: 600,
  chargedAt: null,
  routeDate: "2026-12-10",
  note: null,
  detail: FAILED_TIP_DETAIL,
  stopKind: "laundry_return",
  seq: 3,
};

const late: EarningTip = {
  orderId: "late-order",
  city: "Newport Beach",
  status: "charged",
  chargedCents: 900,
  pendingCents: 0,
  displayCents: 900,
  chargedAt: "2026-12-10T22:14:00.000Z",
  routeDate: "2026-12-02",
  note: "Tip from Tue, Dec 2",
  detail: null,
  stopKind: "laundry_return",
  seq: 1,
};

describe("earnings week", () => {
  it("starts on Monday", () => {
    expect(EARNINGS_WEEK_START_ISODOW).toBe(1);
    expect(weekStartOn("2026-12-10")).toBe("2026-12-07");
    expect(weekStartOn("2026-12-07")).toBe("2026-12-07");
    expect(weekEndOn("2026-12-07")).toBe("2026-12-13");
  });
});

describe("failed and late tips", () => {
  it("parses a failed tip and a late charge note", () => {
    const report = parseEarnings({
      attribution: "return",
      from: "2026-12-10",
      to: "2026-12-10",
      days: [
        {
          service_date: "2026-12-10",
          stops_completed: 2,
          tips_charged_cents: 900,
          tips_pending_cents: 0,
          tips_charged_count: 1,
          tips_pending_count: 0,
          tips: [
            {
              order_id: late.orderId,
              city: late.city,
              status: "charged",
              charged_cents: 900,
              pending_cents: 0,
              display_cents: 900,
              charged_at: late.chargedAt,
              route_date: "2026-12-02",
              note: "Tip from Tue, Dec 2",
              detail: null,
              stop_kind: "laundry_return",
              seq: 1,
            },
            {
              order_id: failed.orderId,
              city: "Irvine",
              status: "not_charged",
              charged_cents: 0,
              pending_cents: 0,
              display_cents: 600,
              charged_at: null,
              route_date: "2026-12-10",
              note: null,
              detail: FAILED_TIP_DETAIL,
              stop_kind: "laundry_return",
              seq: 3,
            },
          ],
          stops: [],
        },
      ],
    });
    expect(report?.days[0]?.tips).toHaveLength(2);
    const tips = report?.days[0]?.tips ?? [];
    expect(chargedCentsOf(tips)).toBe(900);
    expect(pendingCentsOf(tips)).toBe(0);
    expect(tips.find((tip) => tip.orderId === failed.orderId)?.detail).toBe(FAILED_TIP_DETAIL);
  });

  it("speaks failed and late rows without treating the failed amount as paid", () => {
    expect(tipAccessibilityLabel(failed)).toBe("Tip, Irvine, not charged. Tip didn't go through");
    expect(tipAccessibilityLabel(late)).toContain("charged");
    expect(tipAccessibilityLabel(late)).toContain("Tip from Tue, Dec 2");
    expect(chargedCentsOf([failed, late])).toBe(900);
    expect(pendingCentsOf([failed])).toBe(0);
  });
});
