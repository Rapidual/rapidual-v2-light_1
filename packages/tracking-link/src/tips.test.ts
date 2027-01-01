import { describe, expect, it } from "vitest";
import { LINK_TIP_PRESETS_CENTS, linkTipCents, linkTipMessage, parseTipDollars, type LinkTipCode } from "./tips.ts";

describe("a tip from a link", () => {
  it("is a whole number of cents, $1 to $100", () => {
    for (const good of [100, 101, 10_000, ...LINK_TIP_PRESETS_CENTS]) expect(linkTipCents(good)).toBe(good);
    for (const bad of [0, 99, 10_001, -500, 250.5, "400", null, undefined, Number.NaN, Infinity, { valueOf: () => 400 }]) expect(linkTipCents(bad)).toBeNull();
  });
  it("reads what people type", () => {
    expect([parseTipDollars("7"), parseTipDollars("$7.5"), parseTipDollars(" 7.05 "), parseTipDollars("100")]).toEqual([700, 750, 705, 10_000]);
    for (const bad of ["", "0.99", "100.01", "7.555", "1e2", "-5", "7,50", "five"]) expect(parseTipDollars(bad)).toBeNull();
  });
  it("says nothing was charged whenever that's true, and never when we don't know", () => {
    const codes: LinkTipCode[] = ["declined", "insufficient_funds", "expired_card", "incorrect_cvc", "limit", "tips_off", "invalid"];
    for (const code of codes) expect(linkTipMessage(code)).toContain("Nothing was charged");
    expect(linkTipMessage("unknown")).not.toContain("Nothing was charged");
    expect(linkTipMessage("unknown")).toContain("Don't pay again yet");
  });
});
