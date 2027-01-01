import { describe, expect, it } from "vitest";
import { formatUsd, spokenDollars, spokenTipCount, tipRowLabel, tipsPeriodLabel } from "./money";

describe("tip money", () => {
  it("formats cents with tabular-friendly currency text", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(400)).toBe("$4.00");
    expect(formatUsd(1200)).toBe("$12.00");
    expect(formatUsd(123456)).toBe("$1,234.56");
  });

  it("speaks whole dollars the way the earnings card is labeled", () => {
    expect(spokenDollars(1200)).toBe("12 dollars");
    expect(spokenDollars(100)).toBe("1 dollar");
    expect(spokenDollars(450)).toBe("4 dollars and 50 cents");
    expect(tipsPeriodLabel("today", 1200, 3)).toBe("Tips today, 12 dollars, 3 tips");
    expect(spokenTipCount(1)).toBe("1 tip");
    expect(tipRowLabel("Irvine", "2:14 PM", 400)).toBe("Tip, Irvine, 2:14 PM, 4 dollars");
    expect(tipRowLabel(null, "2:14 PM", 400)).toBe("Tip, 2:14 PM, 4 dollars");
  });
});

